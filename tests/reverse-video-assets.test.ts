import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEngine } from '@media-router/engine';
import type { GenerateInput, RenderCompositionRequest } from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import { catalog, planGeneration, searchCatalog } from '@media-router/catalog';
import { getPlaygroundFields } from '../apps/web/app/playground-fields';
import { initialPlaygroundRequest, isPlaygroundDraft } from '../apps/web/app/playground-request';
import { inspectInputBytes } from '../packages/engine/src/input-media';
import { renderReuseIssue, generationReuseIssue } from '../packages/engine/src/reverse-video';
import {
  privateInputBytesFixture,
  privateReadyInputFixture,
  privateStorageFixture,
  privateOutputFixture,
} from './helpers/private-storage';

const project = 'reverse-plan:fixture';
const policy = { project };
const audio = 'bytedance/seed-audio-1.5';
const video = 'bytedance/seedance-2.6';
const assetKey = 'inputs/local/plate.png';
const frame = (key: string): GenerateInput => ({
  modelId: video,
  operation: 'image-to-video',
  reverseVideo: policy,
  input: {
    firstFrame: { assetKey: key },
    prompt: 'Push in slowly.',
    duration: 5,
    resolution: '720p',
    audio: true,
  },
});
/** The shared image with a header of 512x512: BytePlus refuses a frame under 300 pixels a side. */
function frameBytesFixture() {
  const { bytes } = privateInputBytesFixture();
  bytes.writeUInt32BE(512, 16);
  bytes.writeUInt32BE(512, 20);
  return { bytes, ...inspectInputBytes(bytes, 'image/png') };
}
/** Stages and completes a real upload of that image. */
async function readyFrameFixture(engine: ReturnType<typeof createEngine>, workspaceId: string) {
  const { bytes, byteLength } = frameBytesFixture();
  const { key } = await engine.ownedAssets!.prepareUpload(workspaceId, 'image/png', byteLength);
  const staged = await engine.pool.query(
    'SELECT upload_key FROM mr_owned_assets WHERE workspace_id=$1 AND asset_key=$2',
    [workspaceId, key],
  );
  await engine.storage!.writeInput(workspaceId, staged.rows[0].upload_key, bytes, 'image/png');
  return engine.ownedAssets!.completeUpload(workspaceId, key);
}
describe('Reverse Video source isolation', () => {
  const db = new PGlite();
  const query = async (text: string, values?: unknown[]) => {
    if (!values?.length) {
      const results = await db.exec(text);
      const last = results.at(-1);
      return { rows: last?.rows ?? [], rowCount: last?.rows.length || last?.affectedRows || 0 };
    }
    const r = await db.query(text, values);
    return { rows: r.rows, rowCount: r.rows.length || r.affectedRows || 0 };
  };
  const pool = {
    query,
    connect: async () => ({ query, release() {} }),
    end: async () => {},
  } as unknown as Pool;
  const engine = createEngine({
    databaseUrl: 'postgres://pglite/test',
    pool,
    vaultKey: 'ab'.repeat(32),
    storage: privateStorageFixture(),
    mediaRunner: {
      execute: async ({ kind }) => {
        if (kind !== 'prepare-clip') throw new Error('Only local clip preparation is expected');
        return {
          result: {
            operation: 'trim',
            outputAssetIndex: 0,
            width: 16,
            height: 16,
            durationSeconds: 0.2,
          },
          artifacts: [
            {
              kind: 'video',
              mediaType: 'video/mp4',
              bytes: privateInputBytesFixture('video/mp4').bytes,
              width: 16,
              height: 16,
              durationSeconds: 0.2,
            },
          ],
          telemetry: { wallMs: 1, outputSeconds: 0.2, mode: 'trim' },
        };
      },
    },
    providerEnv: { OPENAI_API_KEY: 'sk-synthetic-test', BYTEPLUS_API_KEY: 'synthetic' },
  });
  const imageJob = randomUUID();
  beforeAll(async () => {
    await engine.initialize();
    await engine.ensureWorkspace('local', 50_000_000);
    await db.query(
      `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,reserved_micros,delivery_status)
 VALUES($1,'local','generated-plate',$2,$3,'{}','{}','succeeded',0,'available')`,
      [imageJob, '0'.repeat(64), JSON.stringify({ reverseVideo: policy })],
    );
    for (const [key, mime] of [
      [assetKey, 'image/png'],
      ['frame', 'image/png'],
      ['original', 'video/mp4'],
      ['score', 'audio/wav'],
    ]) {
      await db.query(
        `INSERT INTO mr_owned_assets(asset_key,workspace_id,state,media_type,byte_length,sha256,source_job_id,source_output_index) VALUES($1,'local','ready',$2,512,$3,$4,$5)`,
        [
          key,
          mime,
          'a'.repeat(64),
          key === assetKey ? imageJob : null,
          key === assetKey ? 0 : null,
        ],
      );
    }
  }, 90000);
  afterAll(async () => {
    await engine.close();
    await db.close();
  });
  it('requires a fresh seed image, including on older tagged requests, before spending', async () => {
    const metadata = { project, tags: { workflow: 'reverse-video' } };
    const input: GenerateInput = {
      modelId: video,
      operation: 'reference-to-video',
      metadata,
      input: {
        references: [{ type: 'video', asset: { assetKey: 'original' } }],
        prompt: 'Match this shot.',
      },
    };
    await expect(
      engine.submit({ workspaceId: 'local', idempotencyKey: 'blocked-original', input }),
    ).rejects.toMatchObject({ code: 'reverse_video_reuse_denied' });
    expect(
      (await db.query("SELECT * FROM mr_input_preparations WHERE workspace_id='local'")).rows,
    ).toHaveLength(0);
    expect(() =>
      parseGenerationRequest({
        ...input,
        operation: 'text-to-video',
        input: { prompt: 'Skip the plate' },
      }),
    ).toThrow(/clean image/);
    expect(() =>
      parseGenerationRequest({
        ...input,
        input: {
          references: [{ type: 'image', asset: { url: 'https://example.com/source.png' } }],
        },
      }),
    ).toThrow(/private asset keys/);
    expect(() => parseGenerationRequest({ ...input, reverseVideo: { project: 'other' } })).toThrow(
      /matching project/,
    );
    expect(() =>
      parseGenerationRequest({ ...input, reverseVideo: { project, reuseAudio: true } }),
    ).toThrow();
    expect(parseGenerationRequest({ ...input, metadata: undefined }).operation).toBe(
      'reference-to-video',
    );
  });
  it('trusts only generated project outputs or individually approved assets', async () => {
    expect(await generationReuseIssue(pool, 'local', frame(assetKey))).toBeUndefined();
    expect(await generationReuseIssue(pool, 'other', frame(assetKey))).toBeTruthy();
    expect(
      await generationReuseIssue(pool, 'local', {
        ...frame(assetKey),
        reverseVideo: { project: 'other' },
      }),
    ).toBeTruthy();
    expect(await generationReuseIssue(pool, 'local', frame('frame'))).toBeTruthy();
    expect(
      await generationReuseIssue(pool, 'local', {
        ...frame('frame'),
        reverseVideo: { project, reuseVisuals: ['frame'] },
      }),
    ).toBeUndefined();
    const sound: GenerateInput = {
      modelId: audio,
      operation: 'text-to-audio',
      reverseVideo: policy,
      input: {
        prompt: '[Footsteps.]',
        references: [{ type: 'audio', asset: { assetKey: 'score' } }],
      },
    };
    expect(await generationReuseIssue(pool, 'local', sound)).toBeTruthy();
    expect(
      await generationReuseIssue(pool, 'local', {
        ...sound,
        reverseVideo: { project, reuseAudio: ['score'] },
      }),
    ).toBeUndefined();
  });
  it('admits a registered plate from this project and persists the policy without a provider call', async () => {
    const ready = await readyFrameFixture(engine, 'local');
    await db.query(
      'UPDATE mr_owned_assets SET source_job_id=$1,source_output_index=0 WHERE asset_key=$2',
      [imageJob, ready.assetKey],
    );
    const req = {
      ...frame(ready.assetKey),
      reverseVideo: undefined,
      metadata: { project, tags: { workflow: 'reverse-video' } },
    };
    const options = { workspaceId: 'local', idempotencyKey: 'guarded-animation', input: req };
    const job = await engine.submit(options);
    const stored = await db.query<{ policy: unknown }>(
      "SELECT input->'reverseVideo' AS policy FROM mr_jobs WHERE id=$1",
      [job.id],
    );
    expect(stored.rows[0]?.policy).toEqual(policy);
    expect(job.input.reverseVideo).toBeUndefined(); // Do not include private allowlists in customer replays.
    expect((await engine.submit(options)).id).toBe(job.id);
    await expect(
      engine.submit({
        ...options,
        input: { ...req, reverseVideo: { project, reuseVisuals: ['frame'] } },
      }),
    ).rejects.toMatchObject({ code: 'idempotency_conflict' });
  });
  it('retains the generation project across trims without promoting an uploaded clip', async () => {
    const trim = async (asset: { assetKey: string } | { jobId: string }) => {
      const job = await engine.mediaTasks.submitTask({
        workspaceId: 'local',
        kind: 'prepare-clip',
        idempotencyKey: randomUUID(),
        input: { operation: 'trim', asset, startSeconds: 0, endSeconds: 0.2 },
      });
      expect(await engine.mediaTasks.workOnce()).toBe(true);
      const done = await engine.mediaTasks.getTask('local', job.id);
      expect(done?.status, done?.error?.message).toBe('succeeded');
      const result = done?.result;
      if (!result || !('assetKey' in result) || !result.assetKey)
        throw new Error('Missing prepared clip');
      return { assetKey: result.assetKey };
    };
    const render = (asset: { assetKey: string }, selectedProject = project) =>
      engine.mediaTasks.submitTask({
        workspaceId: 'local',
        kind: 'render',
        idempotencyKey: randomUUID(),
        input: {
          reverseVideo: { project: selectedProject },
          mode: 'timeline',
          width: 1280,
          height: 720,
          durationSeconds: 1,
          clips: [{ id: 'v', asset }],
        },
      });
    const source = await privateReadyInputFixture(engine, 'local', 'video/mp4');
    await expect(render(await trim({ assetKey: source.assetKey }))).rejects.toMatchObject({
      code: 'reverse_video_reuse_denied',
    });
    const output = await privateOutputFixture(engine.storage!, imageJob);
    await db.query('UPDATE mr_jobs SET outputs=$1 WHERE workspace_id=$2 AND id=$3', [
      JSON.stringify([output]),
      'local',
      imageJob,
    ]);
    const clip = await trim(await trim({ jobId: imageJob }));
    await expect(render(clip, 'reverse-plan:other')).rejects.toMatchObject({
      code: 'reverse_video_reuse_denied',
    });
    await expect(render(clip)).resolves.toMatchObject({ status: 'queued' });
  });
  it('rejects a source clip before queuing a render and only admits the approved channel', async () => {
    const uploaded = await privateReadyInputFixture(engine, 'local', 'video/mp4');
    const clips = [{ id: 'v', asset: { assetKey: uploaded.assetKey } }];
    const input = {
      reverseVideo: policy,
      mode: 'timeline',
      width: 1280,
      height: 720,
      durationSeconds: 5,
      clips,
    };
    const submit = (body: unknown) =>
      engine.mediaTasks.submitTask({
        workspaceId: 'local',
        kind: 'render',
        idempotencyKey: 'assemble',
        input: body,
      });
    await expect(submit(input)).rejects.toMatchObject({ code: 'reverse_video_reuse_denied' });
    const approved = { ...input, reverseVideo: { project, reuseVisuals: [uploaded.assetKey] } };
    await expect(submit(approved)).rejects.toMatchObject({ code: 'reverse_video_reuse_denied' });
    const muted = { ...approved, clips: [{ ...clips[0], volume: 0 }] };
    const job = await submit(muted);
    expect(job.status).toBe('queued');
    expect((await submit(muted)).id).toBe(job.id);
    await expect(submit(approved)).rejects.toMatchObject({ code: 'idempotency_conflict' });
  });
  it('checks both channels independently and does not silently mix original sound', async () => {
    const render: RenderCompositionRequest = {
      reverseVideo: policy,
      mode: 'timeline',
      fps: 24,
      width: 1280,
      height: 720,
      durationSeconds: 5,
      clips: [{ id: 'plate', asset: { jobId: imageJob } }],
    };
    expect(await renderReuseIssue(pool, 'local', render)).toBeUndefined();
    const track = { id: 'music', asset: { assetKey: 'score' } };
    expect(
      await renderReuseIssue(pool, 'local', {
        ...render,
        reverseVideo: undefined,
        audioTracks: [track],
      }),
    ).toMatch(/audio/);
    expect(
      await renderReuseIssue(pool, 'local', {
        ...render,
        reverseVideo: { project, reuseAudio: ['score'] },
        audioTracks: [track],
      }),
    ).toBeUndefined();
    const clip = { id: 'source', asset: { assetKey: 'original' } };
    const reuse = {
      ...render,
      clips: [clip],
      reverseVideo: { project, reuseVisuals: ['original'] },
    };
    expect(await renderReuseIssue(pool, 'local', { ...reuse, reverseVideo: policy })).toMatch(
      /visuals/,
    );
    expect(await renderReuseIssue(pool, 'local', reuse)).toMatch(/volume/);
    expect(
      await renderReuseIssue(pool, 'local', { ...reuse, clips: [{ ...clip, volume: 0 }] }),
    ).toBeUndefined();
    expect(
      await renderReuseIssue(pool, 'local', {
        ...reuse,
        reverseVideo: { ...reuse.reverseVideo, reuseAudio: ['original'] },
      }),
    ).toBeUndefined();
  });
});
it('exposes Seed Audio without turning speech-only models into music generators', () => {
  const routes = catalog.routes.filter((r) => r.modelId === audio);
  const model = catalog.models.find((m) => m.id === audio)!;
  const draft = initialPlaygroundRequest(model, routes);
  expect(draft.operation).toBe('text-to-audio');
  expect(isPlaygroundDraft(draft)).toBe(true);
  expect(getPlaygroundFields(audio, draft.operation).find((f) => f.name === 'prompt')?.label).toBe(
    'Audio prompt',
  );
  for (const q of ['music', 'sfx', 'ambience'])
    expect(searchCatalog(q, { operation: 'text-to-audio' }).map((m) => m.id)).toEqual([audio]);
  const request = {
    modelId: audio,
    operation: 'text-to-audio' as const,
    input: { prompt: '[Piano and distant thunder.]' },
  };
  expect(() => parseGenerationRequest({ ...request, modelId: 'openai/gpt-4o-mini-tts' })).toThrow();
  expect(() =>
    parseGenerationRequest({
      ...request,
      input: {
        ...request.input,
        references: [
          { type: 'audio', asset: { assetKey: 'wav' } },
          { type: 'image', asset: { assetKey: 'png' } },
        ],
      },
    }),
  ).toThrow(/combine/);
  for (const route of routes) {
    const costs = ['text-to-audio', 'text-to-speech'].map(
      (operation) =>
        planGeneration(parseGenerationRequest({ ...request, routeId: route.id, operation }), {
          executableRouteIds: [route.id],
        }).candidates[0]?.estimatedCostMicros,
    );
    expect(costs[0]).toBeGreaterThan(0);
    expect(costs[0]).toEqual(costs[1]);
  }
});
