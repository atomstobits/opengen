import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, Operation } from '@media-router/contracts';
import { parseGenerationRequest, validateRouteInput } from '@media-router/contracts/generation';
import { createBytePlusAdapter } from '@media-router/engine';
import { TTS_VOICE_PRESETS } from '../apps/web/app/playground-fields';
import {
  resolveBytePlusSeedTts3Voice,
  resolveFalSeedTts3Voice,
} from '../packages/engine/src/byteplus-tts.js';
import { inputMediaIssue, type MeasuredInput } from '../packages/engine/src/input-media-rules.js';

const seedance26 = 'bytedance/seedance-2.6';
const seedance2 = ['bytedance/seedance-2.0', 'bytedance/seedance-2.0-fast'].concat(
  'bytedance/seedance-2.0-mini',
);
const seedance25 = [seedance26, 'bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash'];
const seedance1 = ['bytedance/seedance-1.0-pro', 'bytedance/seedance-1.0-pro-fast'];
const seedream = ['5.5', '5.0-pro', '5.0-flash', '5.0-lite', '4.5', '4.0'].map(
  (version) => `bytedance/seedream-${version}`,
);

const routeFor = (modelId: string) =>
  catalog.routes.find((entry) => entry.adapter === 'byteplus' && entry.modelId === modelId)!;
const request = (modelId: string, operation: Operation, input: Record<string, unknown>) =>
  parseGenerationRequest({ modelId, operation, billing: 'managed', input } as GenerateInput);
const context = (modelId: string, operation: Operation, input: Record<string, unknown>) => {
  const route = routeFor(modelId);
  return {
    jobId: '00000000-0000-4000-8000-000000000001',
    input: request(modelId, operation, input),
    route,
    deployment: catalog.deployments.find(({ id }) => id === route.deploymentId)!,
  };
};
const uploaded = (extension: string) => [
  { type: 'image', asset: { assetKey: `inputs/w/7c1f0a52.${extension}` } },
];
const url = (name: string) => ({ url: `https://example.com/${name}` });
const pictures = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ type: 'image', asset: url(`${index}.png`) }));

describe('What BytePlus accepts', () => {
  it.each<
    [string, string, Operation, Record<string, unknown>, Record<string, unknown>, string, RegExp]
  >([
    ...seedance1.map(
      (modelId) =>
        [
          `a seed that is too high for ${modelId}`,
          modelId,
          'text-to-video' as Operation,
          { prompt: 'Rain', seed: 2_147_483_648 },
          { prompt: 'Rain', seed: 2_147_483_647 },
          'input.seed',
          /2,147,483,647/,
        ] as [
          string,
          string,
          Operation,
          Record<string, unknown>,
          Record<string, unknown>,
          string,
          RegExp,
        ],
    ),
    ...['bytedance/seedream-5.0-pro', 'bytedance/seedream-5.0-flash'].flatMap((modelId) =>
      [{ references: uploaded('png') }, { references: uploaded('jpg'), background: 'opaque' }].map(
        (good) =>
          [
            `a transparent ${modelId} edit of a JPEG`,
            modelId,
            'image-edit' as Operation,
            {
              prompt: 'Cut it out',
              outputFormat: 'png',
              background: 'transparent',
              references: uploaded('jpg'),
            },
            { prompt: 'Cut it out', outputFormat: 'png', background: 'transparent', ...good },
            'input.references',
            /Seedream 5\.5/,
          ] as [
            string,
            string,
            Operation,
            Record<string, unknown>,
            Record<string, unknown>,
            string,
            RegExp,
          ],
      ),
    ),
  ])('refuses %s', (_name, modelId, operation, bad, good, field, message) => {
    const issues = (input: Record<string, unknown>) =>
      validateRouteInput(request(modelId, operation, input), routeFor(modelId));
    expect(issues(bad)).toMatchObject([{ field }]);
    expect(issues(bad)[0]!.message).toMatch(message);
    expect(issues(good)).toEqual([]);
  });

  it('takes a JPEG for a transparent edit with Seedream 5.5', () => {
    const input = { prompt: 'Cut it out', background: 'transparent', references: uploaded('jpg') };
    expect(
      validateRouteInput(
        request('bytedance/seedream-5.5', 'image-edit', input),
        routeFor('bytedance/seedream-5.5'),
      ),
    ).toEqual([]);
  });

  it.each([
    ['bytedance/seedream-5.5', 10],
    ['bytedance/seedream-4.5', 14],
  ])('takes a limited number of references for %s', (modelId, limit) => {
    const adapter = createBytePlusAdapter({ env: {} });
    const issue = (count: number) =>
      adapter.preflight!(
        context(modelId, 'image-edit', { prompt: 'Merge these', references: pictures(count) }),
      );
    // The model itself has the same limit.
    expect(() => issue(limit + 1)).toThrow('Too many image references');
    expect(issue(limit)).toBeNull();
  });
});

const megabytes = (count: number) => count * 1024 * 1024;
type File = Partial<MeasuredInput>;
const file = (value: File): MeasuredInput => ({
  path: 'references[0].asset',
  type: 'image',
  mediaType:
    value.type === 'video' ? 'video/mp4' : value.type === 'audio' ? 'audio/mpeg' : 'image/png',
  byteLength: 1_000,
  ...value,
});
const video = (value: File): File => ({ type: 'video', ...value });
const audio = (value: File): File => ({ type: 'audio', ...value });
const source = (value: File): File => ({ type: 'video', path: 'sourceVideo', ...value });
const first = (value: File): File => ({ path: 'firstFrame', ...value });
const size = (width: number, height: number) => ({ width, height });
const seconds = (durationSeconds: number) => ({ durationSeconds });

describe('Files that BytePlus accepts', () => {
  const check = (modelId: string, operation: Operation, files: File[]) =>
    inputMediaIssue(routeFor(modelId), operation, files.map(file))?.message ?? null;
  const both = (
    models: string[],
    operation: Operation,
    rows: [File[], File[], RegExp][],
  ): [string, Operation, File[], File[], RegExp][] =>
    models.flatMap((modelId) =>
      rows.map(
        (row) => [modelId, operation, ...row] as [string, Operation, File[], File[], RegExp],
      ),
    );

  it.each([
    ...both([...seedance25, ...seedance2], 'reference-to-video', [
      [[size(299, 400)], [size(300, 400)], /at least 300 pixels/],
      [[size(6001, 4000)], [size(6000, 4000)], /at most 6,000 pixels/],
      [[{ byteLength: megabytes(30) + 1 }], [{ byteLength: megabytes(30) }], /up to 30 MB/],
      [
        [video({ mediaType: 'video/webm' })],
        [video({ mediaType: 'video/quicktime' })],
        /MP4 or MOV.*WebM/,
      ],
      [[video(size(640, 636))], [video(size(640, 640))], /pixels/],
      [[video(size(1626, 650))], [video(size(1625, 650))], /times as wide/],
      [[audio({ mediaType: 'audio/mp4' })], [audio({ mediaType: 'audio/wav' })], /WAV or MP3/],
      [
        [audio({ byteLength: megabytes(15) + 1 })],
        [audio({ byteLength: megabytes(15) })],
        /up to 15 MB/,
      ],
      [[video(seconds(1.5))], [video(seconds(2))], /at least 2 seconds/],
    ]),
    ...both(seedance25, 'reference-to-video', [
      [[video(size(4096, 2168))], [video(size(4096, 2160))], /pixels/],
      [[video(seconds(31))], [video(seconds(30))], /at most 30 seconds/],
      [
        [video(seconds(20)), video(seconds(11))],
        [video(seconds(20)), video(seconds(10))],
        /at most 30 seconds of video in total/,
      ],
      [
        [audio(seconds(20)), audio(seconds(11))],
        [audio(seconds(20)), audio(seconds(10))],
        /at most 30 seconds of audio in total/,
      ],
    ]),
    ...both(seedance2, 'reference-to-video', [
      [[video(size(3840, 2164))], [video(size(3840, 2160))], /pixels/],
      [[video(seconds(16))], [video(seconds(15))], /at most 15 seconds/],
      [
        [video(seconds(10)), video(seconds(6))],
        [video(seconds(10)), video(seconds(5))],
        /at most 15 seconds of video in total/,
      ],
      [[audio(seconds(16))], [audio(seconds(15))], /at most 15 seconds/],
    ]),
    ...both(seedance1, 'image-to-video', [
      [[first(size(299, 400))], [first(size(300, 400))], /at least 300 pixels/],
      [[first(size(1001, 400))], [first(size(1000, 400))], /times as wide/],
      [
        [first({ byteLength: megabytes(30) + 1 })],
        [first({ byteLength: megabytes(30) })],
        /up to 30 MB/,
      ],
    ]),
    ...both([seedance26], 'video-edit', [
      [[source(seconds(3))], [source(seconds(4))], /at least 4 seconds/],
      [[source(seconds(90))], [source(seconds(30))], /at most 30 seconds/],
      [
        [source(seconds(20)), video(seconds(11))],
        [source(seconds(20)), video(seconds(3))],
        /in total/,
      ],
    ]),
    ...both([seedance26], 'video-extend', [
      [[source(seconds(1))], [source(seconds(2))], /at least 2 seconds/],
    ]),
    ...both(['bytedance/seed-audio-1.5'], 'voice-cloning', [
      [[audio({ mediaType: 'audio/ogg' })], [audio({ mediaType: 'audio/wav' })], /WAV or MP3/],
      [
        [audio({ byteLength: megabytes(15) + 1 })],
        [audio({ byteLength: megabytes(15) })],
        /up to 15 MB/,
      ],
      [[audio(seconds(31))], [audio(seconds(30))], /at most 30 seconds/],
      [[audio(seconds(1))], [audio(seconds(2))], /at least 2 seconds/],
    ]),
    ...both(['bytedance/seed-audio-1.5'], 'image-to-audio', [
      [[{ byteLength: megabytes(10) + 1 }], [{ byteLength: megabytes(10) }], /up to 10 MB/],
      [[size(299, 400)], [size(300, 400)], /at least 300 pixels/],
      [[size(1001, 400)], [size(1000, 400)], /times as wide/],
    ]),
    ...both(seedream, 'image-edit', [
      [[size(14, 100)], [size(15, 100)], /at least 15 pixels/],
      [[size(6001, 6000)], [size(6000, 6000)], /36,000,000 pixels/],
      [[size(1601, 100)], [size(1600, 100)], /times as wide/],
      [[{ byteLength: megabytes(30) + 1 }], [{ byteLength: megabytes(30) }], /up to 30 MB/],
    ]),
  ])('checks files for %s %s: %j', (modelId, operation, bad, good, message) => {
    expect(check(modelId, operation, bad)).toMatch(message);
    expect(check(modelId, operation, good)).toBeNull();
  });
});

it('makes a background transparent only for pictures that can have transparency', () => {
  const edit = (
    modelId: string,
    mediaType: string,
    background = 'transparent',
    hasAlpha?: boolean,
  ) =>
    inputMediaIssue(
      routeFor(modelId),
      'image-edit',
      [file({ mediaType, hasAlpha })],
      request(modelId, 'image-edit', {
        prompt: 'Cut it out',
        references: pictures(1),
        outputFormat: 'png',
        background,
      }).input,
    );
  for (const modelId of ['bytedance/seedream-5.0-pro', 'bytedance/seedream-5.0-flash']) {
    expect(edit(modelId, 'image/jpeg')).toMatchObject({
      path: 'references[0].asset',
      message: expect.stringMatching(/^BytePlus needs .*Seedream 5\.5/),
    });
    expect(edit(modelId, 'image/webp')).toBeNull();
    expect(edit(modelId, 'image/jpeg', 'opaque')).toBeNull();
    expect(edit(modelId, 'image/png', 'transparent', false)?.message).toMatch(
      /^BytePlus needs .*Seedream 5\.5/,
    );
    expect(edit(modelId, 'image/png', 'opaque', false)).toBeNull();
    // Not known for every file, so it passes then.
    for (const hasAlpha of [true, undefined])
      expect(edit(modelId, 'image/png', 'transparent', hasAlpha)).toBeNull();
  }
  expect(edit('bytedance/seedream-5.5', 'image/jpeg')).toBeNull();
  expect(edit('bytedance/seedream-5.5', 'image/png', 'transparent', false)).toBeNull();
});

describe('Seed TTS 3.0 voices on BytePlus', () => {
  const modelId = 'bytedance/seed-tts-3.0';
  const env = { BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY: 'test-key' };
  const speech = (voice: string) => context(modelId, 'text-to-speech', { prompt: 'Hello', voice });

  it('knows every voice that the Playground offers', () => {
    const adapter = createBytePlusAdapter({ env });
    for (const voice of TTS_VOICE_PRESETS[modelId]!) {
      expect(resolveBytePlusSeedTts3Voice(voice)).toMatch(/^multi_\w+_v3_uranus_bigtts$/);
      expect(resolveFalSeedTts3Voice(resolveBytePlusSeedTts3Voice(voice))).toBe(voice);
      expect(adapter.preflight!(speech(voice)), voice).toBeNull();
    }
  });

  it.each([
    ['skye_en', 'multi_female_skye_v3_uranus_bigtts'],
    ['rachel_en', 'multi_female_rachel_p1_v3_uranus_bigtts'],
    ['marcus_en', 'multi_male_marcus_v3_uranus_bigtts'],
    ['nora_en', 'multi_female_wens_v3_uranus_bigtts'],
  ])('sends %s as %s', async (voice, listed) => {
    const sent: string[] = [];
    const adapter = createBytePlusAdapter({
      env,
      storeOutput: async () => {
        throw new Error('Nothing to store.');
      },
      fetch: async (input) => {
        sent.push(String(input));
        return Response.json({ error: { code: 'stop_here' } }, { status: 400 });
      },
    });
    await expect(adapter.submit(speech(voice))).rejects.toThrow();
    expect(sent).toEqual([expect.stringContaining(`/text-to-speech/${listed}/`)]);
  });

  it('refuses a fal voice that it cannot translate, and leaves other IDs alone', () => {
    const adapter = createBytePlusAdapter({ env });
    expect(adapter.preflight!(speech('nobody_en'))).toMatch(/multi_female_jane_v3_uranus_bigtts/);
    for (const voice of ['multi_female_lila_v3_uranus_bigtts', 'S_ownvoice1'])
      expect(adapter.preflight!(speech(voice)), voice).toBeNull();
  });
});

describe('Edit and extend prompts for Seedance 2.6 on BytePlus', () => {
  const env = { BYTEPLUS_API_KEY: 'test-key' };
  const extra = [{ type: 'video', asset: url('b.mp4') }];

  it.each<[Operation, string, unknown[], string]>([
    ['video-edit', 'Make it snow', [], 'Edit @Video 1. Make it snow'],
    ['video-extend', 'The cat jumps', [], 'Extend @Video 1. The cat jumps'],
    ['video-edit', 'Replace the hat', extra, 'Edit @Video 1. Replace the hat'],
    ['video-extend', 'Continue into @Video 2', extra, 'Extend @Video 1. Continue into @Video 2'],
    ['video-edit', 'Replace the hat', [], 'Replace the hat'],
    ['video-extend', 'Continue the story', [], 'Continue the story'],
    [
      'video-edit',
      'Replace the hat in @Video 1 with @Video 2',
      extra,
      'Replace the hat in @Video 1 with @Video 2',
    ],
    ['reference-to-video', 'Make it snow', extra, 'Make it snow'],
  ])('sends %s "%s" with %j as "%s"', async (operation, prompt, references, text) => {
    const sent: { content: { type: string; text?: string }[] }[] = [];
    const adapter = createBytePlusAdapter({
      env,
      fetch: async (_url, init) => {
        sent.push(JSON.parse(String(init?.body)));
        return Response.json({ id: 'cgt-1' });
      },
    });
    await adapter.submit(
      context(seedance26, operation, {
        prompt,
        ...(operation === 'reference-to-video' ? {} : { sourceVideo: url('a.mp4') }),
        ...(references.length ? { references } : {}),
      }),
    );
    expect(sent[0]!.content[0]).toEqual({ type: 'text', text });
  });

  it.each(['InvalidParameter.TaskTypeMismatch', 'InvalidParameter.TaskTypeConstraint'])(
    'blames the prompt for %s',
    async (code) => {
      const adapter = createBytePlusAdapter({
        env,
        fetch: async () =>
          Response.json({
            id: 'cgt-1',
            status: 'failed',
            error: { code, message: 'The ratio does not fit the edit task type.' },
          }),
      });
      const result = await adapter.poll!({
        ...context('bytedance/seedance-2.5', 'reference-to-video', {
          prompt: 'Replace the hat',
          references: extra,
        }),
        upstreamId: 'cgt-1',
      });
      expect(result).toMatchObject({
        status: 'failed',
        failureCategory: 'invalid',
        structuredError: { providerCode: 'task_type_mismatch', field: 'input.prompt' },
        error: expect.stringMatching(/Use video-edit or video-extend .* or reword the prompt/),
        billedCostMicros: 0,
        verifiedZeroBill: true,
      });
    },
  );
});
