import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, Operation } from '@media-router/contracts';
import { parseGenerationRequest, validateRouteInput } from '@media-router/contracts/generation';
import { createAlibabaMediaAdapter } from '@media-router/engine';
import { TTS_VOICE_PRESETS } from '../apps/web/app/playground-fields';
import { inputMediaIssue, type MeasuredInput } from '../packages/engine/src/input-media-rules.js';

const singapore = 'alibaba-model-studio-ap-southeast-1';
const beijing = 'alibaba-model-studio-cn-beijing';
const routeFor = (modelId: string, deploymentId = singapore) =>
  catalog.routes.find(
    (entry) =>
      entry.adapter === 'alibaba' &&
      entry.modelId === modelId &&
      entry.deploymentId === deploymentId,
  )!;
const request = (modelId: string, operation: Operation, input: Record<string, unknown>) =>
  parseGenerationRequest({ modelId, operation, billing: 'managed', input } as GenerateInput);
const asset = (type: string, extension: string) => ({
  type,
  asset: { url: `https://example.com/a.${extension}` },
});
const picture = asset('image', 'png');
const clip = asset('video', 'mp4');
const sound = asset('audio', 'mp3');

const flash = 'alibaba/cosyvoice-v3-flash';
const plus = 'alibaba/cosyvoice-v3-plus';
const qwenSpeech = 'qwen/qwen3-tts-flash';
const speech = (voice: string) => ({ prompt: 'Hello', voice });

describe('What Alibaba Cloud accepts', () => {
  it.each([
    [plus, singapore, speech('longxiaochun_v3'), speech('longanhuan'), /longanyang, longanhuan/],
    [
      plus,
      beijing,
      speech('cosyvoice-v3-flash-mine-1a2b'),
      speech('cosyvoice-v3-plus-mine-1a2b'),
      /longanyang, longanhuan/,
    ],
    [flash, singapore, speech('longxiaochun_v3'), speech('longhuhu_v3'), /Beijing route/],
    [flash, beijing, speech('nobody'), speech('longxiaochun_v3'), /does not have this voice/],
    [
      flash,
      singapore,
      speech('cosyvoice-v3-plus-mine-1a2b'),
      speech('cosyvoice-v3-flash-mine-1a2b'),
      /does not have this voice/,
    ],
    [qwenSpeech, singapore, speech('longanyang'), speech('Ono Anna'), /Cherry/],
    [qwenSpeech, beijing, speech('Uncle_fu'), speech('Ono_anna'), /Cherry/],
    [qwenSpeech, beijing, speech('Cherr'), speech('cherry'), /Cherry/],
  ])('checks the voice for %s on %s', (modelId, deploymentId, bad, good, message) => {
    const route = routeFor(modelId, deploymentId);
    const issues = (input: Record<string, unknown>) =>
      validateRouteInput(request(modelId, 'text-to-speech', input), route);
    expect(issues(bad)).toMatchObject([{ field: 'input.voice' }]);
    expect(issues(bad)[0]!.message).toMatch(message);
    expect(issues(good)).toEqual([]);
  });

  it.each([flash, plus, qwenSpeech])('has every voice the Playground offers for %s', (modelId) => {
    for (const voice of TTS_VOICE_PRESETS[modelId]!)
      expect(
        validateRouteInput(request(modelId, 'text-to-speech', speech(voice)), routeFor(modelId)),
        voice,
      ).toEqual([]);
  });

  const edit = { prompt: 'Make it blue', references: [picture] };
  it.each<
    [string, string, Operation, Record<string, unknown>, Record<string, unknown>, string, RegExp]
  >([
    ...['alibaba/happy-wan', 'alibaba/happy-wan-prime'].flatMap((modelId) =>
      [picture, sound].map(
        (extra) =>
          [
            `${modelId} extension with an ${extra.type}`,
            modelId,
            'video-extend' as Operation,
            { prompt: 'Go on', sourceVideo: clip.asset, references: [extra] },
            { prompt: 'Go on', sourceVideo: clip.asset, references: [clip] },
            'input.references',
            new RegExp(`no ${extra.type} references`),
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
    [
      'Wan 3.0 output that leaves no room for the reference video',
      'alibaba/wan-3.0',
      'reference-to-video',
      { prompt: 'Dance', references: [clip], duration: 30 },
      { prompt: 'Dance', references: [clip], duration: 29 },
      'input.duration',
      /30 seconds of input and output video/,
    ],
    [
      'Wan 3.0 Prime at 30 seconds with a picture',
      'alibaba/wan-3.0-prime',
      'reference-to-video',
      { prompt: 'Dance', references: [picture, clip], duration: 30 },
      { prompt: 'Dance', references: [picture], duration: 30 },
      'input.duration',
      /30 seconds of input and output video/,
    ],
    [
      'Qwen Image 2.1 Turbo negative prompt',
      'qwen/image-2.1-turbo',
      'text-to-image',
      { prompt: 'A cat', negativePrompt: 'dogs' },
      { prompt: 'A cat', negativePrompt: ' ' },
      'input.negativePrompt',
      /in the prompt/,
    ],
    [
      'Qwen Image 2.1 Pro negative prompt',
      'alibaba/qwen-image-2.1-pro',
      'image-edit',
      { ...edit, negativePrompt: 'dogs' },
      edit,
      'input.negativePrompt',
      /in the prompt/,
    ],
    ...['qwen/image-2.1-turbo', 'alibaba/qwen-image-2.1-pro', 'alibaba/qwen-image-3.0-pro'].flatMap(
      (modelId) =>
        [-1, 2_147_483_647].map(
          (good) =>
            [
              `${modelId} seed that is too high, but not ${good}`,
              modelId,
              'text-to-image' as Operation,
              { prompt: 'A cat', seed: 2_147_483_648 },
              { prompt: 'A cat', seed: good },
              'input.seed',
              /Leave seed out/,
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

  it('keeps the negative prompt of Qwen Image 3.0 Pro', () => {
    const modelId = 'alibaba/qwen-image-3.0-pro';
    expect(
      validateRouteInput(
        request(modelId, 'text-to-image', { prompt: 'A cat', negativePrompt: 'dogs' }),
        routeFor(modelId),
      ),
    ).toEqual([]);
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

describe('Files that Alibaba Cloud accepts', () => {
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
    ...both(['alibaba/happy-wan', 'alibaba/happy-wan-prime'], 'reference-to-video', [
      [
        [video({ mediaType: 'video/webm' })],
        [video({ mediaType: 'video/quicktime' })],
        /MP4 or MOV.*WebM/,
      ],
      [[audio({ mediaType: 'audio/ogg' })], [audio({ mediaType: 'audio/wav' })], /WAV or MP3.*OGG/],
      [
        [audio({ byteLength: megabytes(15) + 1 })],
        [audio({ byteLength: megabytes(15) })],
        /up to 15 MB/,
      ],
      [[{ byteLength: megabytes(30) + 1 }], [{ byteLength: megabytes(30) }], /up to 30 MB/],
      [[size(239, 500)], [size(240, 500)], /at least 240 pixels/],
      [[size(8001, 4000)], [size(8000, 4000)], /at most 8,000 pixels/],
      [[size(2401, 300)], [size(2400, 300)], /times as wide/],
      [[size(300, 2401)], [size(300, 2400)], /times as wide/],
      [[video(size(4097, 2000))], [video(size(4096, 2000))], /at most 4,096 pixels/],
      [[video(size(400, 239))], [video(size(400, 240))], /at least 240 pixels/],
      [[video(seconds(1.5))], [video(seconds(2))], /at least 2 seconds/],
      [[audio(seconds(46))], [audio(seconds(45))], /at most 45 seconds/],
      [
        [video(seconds(20)), video(seconds(20)), video(seconds(20))],
        [video(seconds(20)), video(seconds(20)), video(seconds(5))],
        /at most 45 seconds of video in total/,
      ],
    ]),
    ...both(['alibaba/happy-wan', 'alibaba/happy-wan-prime'], 'video-edit', [
      [[source(seconds(100))], [source(seconds(45))], /at most 45 seconds/],
      [
        [source(seconds(30)), video(seconds(20))],
        [source(seconds(30)), video(seconds(15))],
        /in total/,
      ],
    ]),
    ...both(['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'], 'reference-to-video', [
      [
        [video({ mediaType: 'video/webm' })],
        [video({ mediaType: 'video/quicktime' })],
        /MP4 or MOV/,
      ],
      [[audio({ mediaType: 'audio/flac' })], [audio({ mediaType: 'audio/wav' })], /WAV or MP3/],
      [
        [audio({ byteLength: megabytes(15) + 1 })],
        [audio({ byteLength: megabytes(15) })],
        /up to 15 MB/,
      ],
      [[{ byteLength: megabytes(20) + 1 }], [{ byteLength: megabytes(20) }], /up to 20 MB/],
      [[size(239, 500)], [size(240, 500)], /at least 240 pixels/],
      [[size(2401, 300)], [size(2400, 300)], /times as wide/],
      [[video(size(4097, 2000))], [video(size(4096, 2000))], /at most 4,096 pixels/],
      [[video(seconds(0.5))], [video(seconds(1))], /at least 1 second/],
      [[video(seconds(20))], [video(seconds(15))], /at most 15 seconds/],
      [
        [audio(seconds(10)), audio(seconds(10))],
        [audio(seconds(10)), audio(seconds(5))],
        /at most 15 seconds of audio in total/,
      ],
    ]),
    ...both(['alibaba/wan-3.0'], 'image-to-video', [
      [[first(size(8001, 4000))], [first(size(8000, 4000))], /at most 8,000 pixels/],
    ]),
    ...both(
      ['qwen/image-2.1-turbo', 'alibaba/qwen-image-2.1-pro', 'alibaba/qwen-image-3.0-pro'],
      'image-edit',
      [
        [[{ byteLength: megabytes(10) + 1 }], [{ byteLength: megabytes(10) }], /up to 10 MB/],
        [[size(8001, 4000)], [size(8000, 4000)], /at most 8,000 pixels/],
        [[size(1001, 100)], [size(1000, 100)], /times as wide/],
        [[size(100, 1001)], [size(100, 1000)], /times as wide/],
      ],
    ),
    ...both(['alibaba/happy-horse-1.1'], 'image-to-video', [
      [[first(size(299, 500))], [first(size(300, 500))], /at least 300 pixels/],
      [[first(size(400, 1001))], [first(size(400, 1000))], /times as wide/],
      [
        [first({ byteLength: megabytes(20) + 1 })],
        [first({ byteLength: megabytes(20) })],
        /up to 20 MB/,
      ],
    ]),
    ...both(['alibaba/happy-horse-1.1'], 'reference-to-video', [
      [[size(399, 4000)], [size(400, 4000)], /at least 400 pixels/],
      [[{ byteLength: megabytes(20) + 1 }], [{ byteLength: megabytes(20) }], /up to 20 MB/],
    ]),
    ...both([flash, plus], 'voice-cloning', [
      [
        [audio({ mediaType: 'audio/flac' })],
        [audio({ mediaType: 'audio/mp4' })],
        /WAV, MP3 or M4A.*FLAC/,
      ],
      [
        [audio({ byteLength: megabytes(10) + 1 })],
        [audio({ byteLength: megabytes(10) })],
        /up to 10 MB/,
      ],
      [[audio(seconds(61))], [audio(seconds(60))], /at most 60 seconds/],
    ]),
  ])('checks files for %s %s: %j', (modelId, operation, bad, good, message) => {
    expect(check(modelId, operation, bad)).toMatch(message);
    expect(check(modelId, operation, good)).toBeNull();
  });
});

it('makes 30 seconds of Wan 3.0 input and output video together', () => {
  const check = (modelId: string, files: File[], duration: number | 'auto') =>
    inputMediaIssue(
      routeFor(modelId),
      'reference-to-video',
      files.map(file),
      request(modelId, 'reference-to-video', { prompt: 'Dance', references: [clip], duration })
        .input,
    )?.message ?? null;
  for (const modelId of ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime']) {
    const clips = [video(seconds(8)), video(seconds(4.05)), audio(seconds(9)), {}];
    expect(check(modelId, clips, 19)).toMatch(
      /^Alibaba Cloud takes at most 30 seconds of input and output video together.*duration to 18 or less/,
    );
    expect(check(modelId, clips, 18)).toBeNull();
    expect(check(modelId, clips, 'auto')).toBeNull();
    expect(check(modelId, [video({})], 29)).toBeNull();
  }
});

describe('What Alibaba Cloud is sent', () => {
  const qwen = async (
    modelId: string,
    operation: Operation,
    input: Record<string, unknown>,
    measured: File[] = [],
  ) => {
    const sent: { parameters: Record<string, unknown> }[] = [];
    const adapter = createAlibabaMediaAdapter({
      env: {
        ALIBABA_AP_SOUTHEAST_1_API_KEY: 'test-key',
        ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://ws.ap-southeast-1.maas.aliyuncs.com/api/v1',
      },
      fetch: async (_url, init) => {
        sent.push(JSON.parse(String(init?.body)));
        return Response.json({ output: { task_id: 'task-1', task_status: 'PENDING' } });
      },
    });
    const route = routeFor(modelId);
    await adapter.submit({
      jobId: '00000000-0000-4000-8000-000000000001',
      input: request(modelId, operation, { prompt: 'A cat', ...input }),
      route,
      deployment: catalog.deployments.find(({ id }) => id === route.deploymentId)!,
      measuredInputs: measured.map(file),
    });
    return sent[0]!.parameters;
  };
  const qwenModels = [
    'qwen/image-2.1-turbo',
    'alibaba/qwen-image-2.1-pro',
    'alibaba/qwen-image-3.0-pro',
  ];

  it.each(qwenModels)('leaves out seed -1 for %s, which means a random seed', async (modelId) => {
    expect(await qwen(modelId, 'text-to-image', { seed: -1 })).not.toHaveProperty('seed');
    expect(await qwen(modelId, 'text-to-image', { seed: 0 })).toMatchObject({ seed: 0 });
  });

  it.each([
    [[1500, 1000], '1K', '1248*832'],
    [[1000, 1500], '2K', '1664*2496'],
    [[800, 800], '1K', '1024*1024'],
    [[800, 800], '2K', '2048*2048'],
    [[8000, 1000], '1K', '2048*512'],
    [[1000, 8000], '2K', '1024*4096'],
  ])('gives an edit of a picture of %j at %s the size %s', async (sides, resolution, wanted) => {
    const edit = (
      input: Record<string, unknown>,
      measured: File[] = [size(sides[0]!, sides[1]!)],
    ) =>
      qwen(qwenModels[0]!, 'image-edit', { references: [picture], resolution, ...input }, measured);
    expect(await edit({})).toMatchObject({ size: wanted });
    // The price depends on the number of pixels.
    const [width, height] = wanted.split('*').map(Number) as [number, number];
    expect(width * height).toBeLessThanOrEqual(resolution === '1K' ? 1024 ** 2 : 2048 ** 2);

    const square = resolution === '1K' ? '1024*1024' : '2048*2048';
    expect(await edit({ aspectRatio: '1:1' })).toMatchObject({ size: square });
    expect(await edit({}, [])).toMatchObject({ size: square });
  });

  it.each([
    ['Ono_anna', 'Ono Anna'],
    ['cherry', 'Cherry'],
    ['Radio Gol', 'Radio Gol'],
  ])('spells the Qwen3-TTS voice %s the way it is listed', async (voice, listed) => {
    const sent: { input: { voice: string } }[] = [];
    const adapter = createAlibabaMediaAdapter({
      env: {
        ALIBABA_AP_SOUTHEAST_1_API_KEY: 'test-key',
        ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://ws.ap-southeast-1.maas.aliyuncs.com/api/v1',
      },
      fetch: async (_url, init) => {
        sent.push(JSON.parse(String(init?.body)));
        return Response.json({
          request_id: 'r1',
          output: { audio: { url: 'https://out.oss-ap-southeast-1.aliyuncs.com/a.wav' } },
          usage: { characters: 5 },
        });
      },
    });
    const route = routeFor(qwenSpeech);
    await adapter.submit({
      jobId: '00000000-0000-4000-8000-000000000001',
      input: request(qwenSpeech, 'text-to-speech', speech(voice)),
      route,
      deployment: catalog.deployments.find(({ id }) => id === route.deploymentId)!,
    });
    expect(sent.map(({ input }) => input.voice)).toEqual([listed]);
  });
});
