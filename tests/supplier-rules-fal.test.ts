import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, Operation, Route } from '@media-router/contracts';
import { parseGenerationRequest, validateRouteInput } from '@media-router/contracts/generation';
import { createFalAdapter } from '@media-router/engine';
import { inputMediaIssue, type MeasuredInput } from '../packages/engine/src/input-media-rules.js';
import { megabyte } from '../packages/engine/src/units.js';

type Input = Record<string, unknown>;

const image = { url: 'https://example.com/a.png' };
const video = { url: 'https://example.com/a.mp4' };
const audio = { url: 'https://example.com/a.mp3' };
const images = (count: number) => Array.from({ length: count }, () => image);
const reference = (type: string) => ({
  type,
  asset: type === 'video' ? video : type === 'audio' ? audio : image,
});
const picture = { references: [reference('image')] };
const prompt = 'A lighthouse at dawn';
const seed = (value: number) => ({ prompt, seed: value });

const falRoute = (modelId: string, operation: Operation): Route =>
  catalog.routes.find(
    (route) =>
      route.adapter === 'fal' && route.modelId === modelId && route.operations.includes(operation),
  )!;
/** With the defaults filled in, as the gateway checks it. */
const parsed = (modelId: string, operation: Operation, input: Input): GenerateInput =>
  parseGenerationRequest({ modelId, operation, billing: 'managed', input });
const fields = (modelId: string, operation: Operation, input: Input) =>
  validateRouteInput(parsed(modelId, operation, input), falRoute(modelId, operation)).map(
    ({ field }) => field,
  );

function falAdapter(mask?: Buffer) {
  const bodies: Input[] = [];
  const adapter = createFalAdapter({
    env: { FAL_KEY: 'fal-fixture-key' },
    readAsset: async () => {
      if (!mask) throw new Error('No file was expected to be read.');
      return { bytes: mask, mediaType: 'image/png' };
    },
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)) as Input);
      return Response.json({ request_id: 'fixture' });
    },
  });
  const context = (modelId: string, operation: Operation, input: Input) => {
    const route = falRoute(modelId, operation);
    const deployment = catalog.deployments.find(({ id }) => id === route.deploymentId)!;
    return { jobId: 'job', input: parsed(modelId, operation, input), route, deployment };
  };
  return {
    preflight: (...request: Parameters<typeof context>) => adapter.preflight!(context(...request)),
    async sent(...request: Parameters<typeof context>) {
      await adapter.submit(context(...request));
      return bodies.at(-1)!;
    },
  };
}

describe('What fal refuses, beside the nearest request that it takes', () => {
  it.each<[string, Operation, Input]>([
    ['bytedance/seedance-2.0', 'image-to-video', { firstFrame: image }],
    ['bytedance/seedance-2.0', 'reference-to-video', picture],
    ['bytedance/seedance-2.0-fast', 'image-to-video', { firstFrame: image }],
    ['bytedance/seedance-2.0-mini', 'reference-to-video', picture],
    ['bytedance/seedance-1.0-pro', 'image-to-video', { firstFrame: image }],
    ['bytedance/seedance-1.0-pro-fast', 'image-to-video', { firstFrame: image }],
    ['google/gemini-omni-1.2-flash', 'image-to-video', { firstFrame: image }],
    ['google/gemini-omni-1.2-flash', 'video-extend', { sourceVideo: video }],
    ['google/gemini-omni-1.1-flash', 'reference-to-video', picture],
    ['google/gemini-omni-1.1-flash', 'video-edit', { sourceVideo: video }],
    ['xai/grok-imagine-video-1.5', 'reference-to-video', picture],
    ['xai/grok-imagine-video-1.5-lite', 'image-to-video', { firstFrame: image }],
    ['xai/grok-imagine-video', 'video-edit', { sourceVideo: video }],
    ['xai/grok-imagine-video', 'video-extend', { sourceVideo: video }],
    ['minimax/h3', 'image-to-video', { firstFrame: image }],
    ['minimax/h3-max', 'reference-to-video', picture],
    ['fal/h3-max-turbo', 'image-to-video', { firstFrame: image }],
    ['bfl/flux-3-video', 'image-to-video', { firstFrame: image }],
    ['bfl/flux-3-video', 'video-extend', { sourceVideo: video }],
    ['fal/flux-3-max-video', 'image-to-video', { firstFrame: image }],
    ['alibaba/happy-horse-1.1', 'reference-to-video', picture],
  ])('%s %s without a prompt', (modelId, operation, input) => {
    expect(fields(modelId, operation, input)).toEqual(['input.prompt']);
    expect(fields(modelId, operation, { ...input, prompt })).toEqual([]);
  });

  it.each<[string, Operation]>([
    ['bytedance/seedance-2.5', 'image-to-video'],
    ['alibaba/happy-horse-1.1', 'image-to-video'],
    ['kling/kling-4.5-preview', 'image-to-video'],
  ])('%s %s needs no prompt', (modelId, operation) => {
    expect(fields(modelId, operation, { firstFrame: image })).toEqual([]);
  });

  const element = (count: number) => ({
    prompt,
    elements: [{ id: 'hero', images: images(count) }],
  });
  const shot = (length: number) => ({
    duration: 5,
    shots: [{ prompt: 'a'.repeat(length), duration: 5 }],
  });
  const text = (length: number) => ({ prompt: 'a'.repeat(length) });
  const keyframes = (...at: (string | undefined)[]) => ({
    prompt,
    firstFrame: image,
    keyframes: at.map((value) => ({ image, ...(value ? { at: value } : {}) })),
  });
  const masked = { prompt, ...picture, mask: image };

  it.each<[string, Operation, Input, Input, string]>([
    ['kling/kling-4.0', 'reference-to-video', element(5), element(4), 'elements[0].images'],
    ['kling/kling-4.0-flash', 'reference-to-video', element(5), element(1), 'elements[0].images'],
    [
      'kling/kling-4.0-flash',
      'video-edit',
      { ...element(5), sourceVideo: video },
      { ...element(4), sourceVideo: video },
      'elements[0].images',
    ],
    [
      'kling/kling-4.0',
      'text-to-video',
      { prompt, ...shot(513) },
      { prompt, ...shot(512) },
      'shots[0].prompt',
    ],
    [
      'kling/kling-4.0',
      'image-to-video',
      { firstFrame: image, ...shot(513) },
      { firstFrame: image, ...shot(512) },
      'shots[0].prompt',
    ],
    [
      'kling/kling-4.0',
      'image-to-video',
      keyframes('end', 'start'),
      keyframes(undefined, undefined),
      'keyframes',
    ],
    [
      'kling/kling-4.5-preview',
      'image-to-video',
      { lastFrame: image },
      { prompt, lastFrame: image },
      'prompt',
    ],
    [
      'minimax/h3',
      'reference-to-video',
      { prompt, references: [reference('image'), reference('audio')], targetAudio: audio },
      { prompt, references: [reference('image'), reference('video')], targetAudio: audio },
      'targetAudio',
    ],
    [
      'minimax/h3-max',
      'text-to-video',
      { prompt, targetAudio: audio, duration: 1.9 },
      { prompt, targetAudio: audio, duration: 2 },
      'duration',
    ],
    [
      'alibaba/wan-3.0',
      'reference-to-video',
      { prompt, references: [reference('document')], thinking: false },
      { prompt, references: [reference('document')] },
      'thinking',
    ],
    [
      'alibaba/happy-wan',
      'video-extend',
      { prompt, sourceVideo: video, ...picture },
      { prompt, sourceVideo: video, references: [reference('video')] },
      'references',
    ],
    [
      'alibaba/happy-wan',
      'video-extend',
      { prompt, sourceVideo: video, references: [reference('audio')] },
      { prompt, sourceVideo: video },
      'references',
    ],
    ['xai/grok-imagine-video-1.5', 'text-to-video', text(4097), text(4096), 'prompt'],
    ['xai/grok-imagine-image-2.0', 'text-to-image', text(8001), text(8000), 'prompt'],
    ['fal/qwen-image-3', 'text-to-image', text(5001), text(5000), 'prompt'],
    [
      'fal/qwen-image-3',
      'image-edit',
      { prompt, ...picture, negativePrompt: 'a'.repeat(501) },
      { prompt, ...picture, negativePrompt: 'a'.repeat(500) },
      'negativePrompt',
    ],
    ['minimax/speech-02-hd', 'text-to-speech', text(5001), text(5000), 'prompt'],
    ['google/nano-banana-3', 'text-to-image', text(2), text(3), 'prompt'],
    ['google/nano-banana-2-lite', 'text-to-image', text(2), text(3), 'prompt'],
    ['google/nano-banana-2.1', 'text-to-image', text(50_001), text(50_000), 'prompt'],
    ['alibaba/wan-3.0-prime', 'text-to-video', seed(2_147_483_648), seed(2_147_483_647), 'seed'],
    ['alibaba/happy-horse-1.1', 'text-to-video', seed(2_147_483_648), seed(-1), 'seed'],
    ['fal/qwen-image-3', 'text-to-image', seed(2_147_483_648), seed(-1), 'seed'],
    [
      'bytedance/seedance-1.0-pro',
      'text-to-video',
      { prompt, aspectRatio: 'auto' },
      { prompt },
      'aspectRatio',
    ],
    [
      'google/nano-banana-3',
      'image-edit',
      { ...masked, aspectRatio: '16:9' },
      { ...masked, aspectRatio: 'source' },
      'aspectRatio',
    ],
    ...[
      'minimax/h3-image',
      'minimax/h3-image-highspeed',
      'bfl/flux-3-image',
      'bfl/flux-3-klein',
    ].map((modelId): [string, Operation, Input, Input, string] => [
      modelId,
      'text-to-image',
      { prompt, promptExpansion: 'quality' },
      { prompt, promptExpansion: true },
      'promptExpansion',
    ]),
    [
      'bytedance/seedream-4.5',
      'text-to-image',
      { prompt, size: { width: 14_143, height: 1024 } },
      { prompt, size: { width: 14_142, height: 1024 } },
      'size',
    ],
    [
      'xai/grok-tts',
      'text-to-speech',
      { prompt, voice: 'Kore' },
      { prompt, voice: 'Orion' },
      'voice',
    ],
    [
      'bytedance/seed-tts-3.0',
      'text-to-speech',
      { prompt, voice: 'Kore' },
      { prompt, voice: 'sun_wukong_zh' },
      'voice',
    ],
    [
      'elevenlabs/eleven-v4',
      'text-to-speech',
      { prompt, voice: 'Kore' },
      { prompt, voice: 'pqHfZKP75CvOlQylNhV4' },
      'voice',
    ],
    [
      'elevenlabs/turbo-v2.5',
      'text-to-speech',
      { prompt, voice: 'Callum' },
      { prompt, voice: 'George' },
      'voice',
    ],
  ])('%s %s: %j', (modelId, operation, refused, taken, field) => {
    expect(fields(modelId, operation, refused)).toEqual([`input.${field}`]);
    expect(fields(modelId, operation, taken)).toEqual([]);
    expect(falAdapter().preflight(modelId, operation, taken)).toBeNull();
  });

  it('refuses a 4-second MiniMax H3 video and takes one of 5 seconds', () => {
    const h3 = (duration: number) => fields('minimax/h3', 'text-to-video', { prompt, duration });
    expect(h3(4)).toContain('input.duration');
    expect(h3(5)).toEqual([]);
  });

  it('refuses a source video that Grok Imagine would cut at 8 seconds', () => {
    const route = falRoute('xai/grok-imagine-video', 'video-edit');
    const source = (durationSeconds: number) =>
      inputMediaIssue(route, 'video-edit', [
        {
          path: 'sourceVideo',
          type: 'video',
          mediaType: 'video/mp4',
          byteLength: 1_000,
          durationSeconds,
        },
      ]);
    expect(source(8.3)?.message).toMatch(/cuts .* after 8 seconds.*has 8.3 seconds/);
    expect(source(8)).toBeNull();
  });
});

describe('Clips that fal would refuse', () => {
  type Clips = { path?: string; type?: 'video' | 'audio'; source?: number; seconds: number[] };
  const reference = 'reference-to-video';
  const audio = 'audio';
  const targetAudio = 'targetAudio';
  const clip = (path: string, type: 'video' | 'audio', durationSeconds: number) => ({
    path,
    type,
    mediaType: type === 'video' ? 'video/mp4' : 'audio/mpeg',
    byteLength: megabyte,
    durationSeconds,
  });
  const measured = ({ path, type = 'video', source, seconds }: Clips): MeasuredInput[] => [
    ...(source ? [clip('sourceVideo', 'video', source)] : []),
    ...seconds.map((value, index) => clip(path ?? `references[${index}].asset`, type, value)),
  ];
  const edit = 'video-edit';
  const extend = 'video-extend';
  const source = (...values: number[]): Clips => ({ path: 'sourceVideo', seconds: values });
  const sound = (...values: number[]): Clips => ({ type: audio, seconds: values });

  it.each<[string, Operation, Clips, Clips]>([
    ...['bytedance/seedance-2.0', 'bytedance/seedance-2.0-fast', 'bytedance/seedance-2.0-mini']
      .concat('alibaba/wan-3.0', 'alibaba/wan-3.0-prime')
      .flatMap((modelId): [string, Operation, Clips, Clips][] => [
        [modelId, reference, { seconds: [8, 8] }, { seconds: [8, 7] }],
        [modelId, reference, { type: audio, seconds: [16] }, { type: audio, seconds: [1, 14] }],
      ]),
    // The page gives the least for all clips together, not for each.
    ['bytedance/seedance-2.0', reference, { seconds: [1] }, { seconds: [1, 1] }],
    ...['bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash', 'bytedance/seedance-2.6'].flatMap(
      (modelId): [string, Operation, Clips, Clips][] => [
        [modelId, reference, { seconds: [1.5, 5] }, { seconds: [1.8, 5] }],
        [modelId, reference, { seconds: [16, 15] }, { seconds: [15, 15.2] }],
        [modelId, reference, { type: audio, seconds: [1] }, { type: audio, seconds: [1.8] }],
        [modelId, reference, { type: audio, seconds: [31] }, { type: audio, seconds: [30.2] }],
      ],
    ),
    ...['minimax/h3', 'minimax/h3-max', 'fal/h3-max-turbo'].flatMap(
      (modelId): [string, Operation, Clips, Clips][] => [
        [modelId, reference, { seconds: [1, 5] }, { seconds: [2, 5] }],
        [modelId, reference, { seconds: [8, 8] }, { seconds: [8, 7] }],
        [modelId, reference, { type: audio, seconds: [1] }, { type: audio, seconds: [2] }],
        [modelId, reference, { type: audio, seconds: [8, 8] }, { type: audio, seconds: [8, 7] }],
        // fal cuts a longer one to the length of the video.
        ...(modelId === 'minimax/h3'
          ? [reference, 'text-to-video' as const]
          : (['text-to-video', 'image-to-video'] as const)
        ).map((operation): [string, Operation, Clips, Clips] => [
          modelId,
          operation,
          { path: targetAudio, type: audio, seconds: [1] },
          { path: targetAudio, type: audio, seconds: [90] },
        ]),
      ],
    ),
    ...(
      [
        ['kling/kling-4.0', 30],
        ['kling/kling-4.0-flash', 20],
      ] as const
    ).flatMap(([modelId, most]): [string, Operation, Clips, Clips][] => [
      [modelId, reference, { seconds: [2.5] }, { seconds: [3] }],
      [modelId, reference, { seconds: [most + 1] }, { seconds: [most + 0.05] }],
      [modelId, reference, { seconds: [most - 5, 6] }, { seconds: [most - 5, 5] }],
      [
        modelId,
        reference,
        { path: 'elements[0].video', seconds: [9] },
        { path: 'elements[0].video', seconds: [8.05] },
      ],
      [modelId, edit, source(2), source(3)],
      [modelId, edit, source(45), source(most + 0.05)],
      [modelId, edit, { source: most - 5, seconds: [6] }, { source: most - 5, seconds: [5] }],
    ]),
    ['bytedance/seedance-2.6', edit, source(1.5), source(1.8)],
    ['bytedance/seedance-2.6', edit, source(45), source(30.2)],
    ['bytedance/seedance-2.6', edit, { source: 20, seconds: [11] }, { source: 20, seconds: [10] }],
    ['bytedance/seedance-2.6', edit, sound(31), sound(30.2)],
    // fal uses the end of a long clip when it extends one.
    ['bytedance/seedance-2.6', extend, source(121), source(120)],
    ['bytedance/seedance-2.6', extend, { seconds: [16, 15] }, { seconds: [15, 15.2] }],
    ['alibaba/happy-wan', reference, { seconds: [1.5] }, { seconds: [2] }],
    ['alibaba/happy-wan', reference, { seconds: [30, 30] }, { seconds: [30, 15] }],
    ...[reference, edit].flatMap((operation): [string, Operation, Clips, Clips][] => [
      ['alibaba/happy-wan', operation as Operation, sound(1.5), sound(2)],
      ['alibaba/happy-wan', operation as Operation, sound(30, 16), sound(30, 15)],
    ]),
    ['alibaba/happy-wan', edit, { source: 30, seconds: [16] }, { source: 30, seconds: [15] }],
    ['alibaba/happy-wan', extend, { source: 30, seconds: [16] }, { source: 30, seconds: [15] }],
    ['google/gemini-omni-1.1-flash', reference, { seconds: [11] }, { seconds: [10, 10, 10] }],
    ['google/gemini-omni-1.2-flash', reference, { seconds: [16] }, { seconds: [15, 15, 15] }],
    ['google/gemini-omni-1.2-flash', edit, source(20), source(15)],
    ['bfl/flux-3-video', edit, source(20), source(15)],
    ['bfl/flux-3-video', extend, source(20), source(15)],
    ['xai/grok-imagine-video', extend, source(1.5), source(2)],
    ['xai/grok-imagine-video', extend, source(20), source(15)],
    ['meta/muse-video-2', edit, source(2), source(4)],
    ['meta/muse-video-2', edit, { source: 20, seconds: [11] }, { source: 20, seconds: [10] }],
    ['meta/muse-video-2', extend, source(2), source(300)],
    ['bytedance/seed-audio-1.5', 'voice-cloning', sound(1.5), sound(2)],
    ['bytedance/seed-audio-1.5', 'text-to-audio', sound(31), sound(30, 30)],
    ['bytedance/seed-audio-1.5', 'audio-separation', sound(1.5), sound(2)],
    ['bytedance/seed-audio-1.5', 'audio-separation', sound(361), sound(360)],
    ['bytedance/seed-audio-1.5', 'video-dubbing', sound(31), sound(30)],
    ['bytedance/seed-audio-1.5', 'video-dubbing', source(3), source(4)],
    ['bytedance/seed-audio-1.5', 'video-translation', source(361), source(360)],
  ])('checks clip lengths for %s %s: %j', (modelId, operation, refused, taken) => {
    const routes = catalog.routes.filter(
      (route) => route.adapter === 'fal' && route.modelId === modelId,
    );
    expect(routes).not.toEqual([]);
    for (const route of routes) {
      expect(inputMediaIssue(route, operation, measured(refused))?.message).toMatch(
        /^fal (?:takes|needs) .* seconds/,
      );
      expect(inputMediaIssue(route, operation, measured(taken))).toBeNull();
    }
  });

  it('checks the size of Seedance clips and the target audio of H3', () => {
    const issue = (modelId: string, clip: Clips, more: Partial<MeasuredInput>) =>
      inputMediaIssue(falRoute(modelId, reference), reference, [{ ...measured(clip)[0]!, ...more }])
        ?.message ?? null;
    const sound = { type: audio, seconds: [10] } as const satisfies Clips;
    const target = { ...sound, path: targetAudio };
    for (const [modelId, clip] of [
      ['bytedance/seedance-2.0', sound],
      ['bytedance/seedance-2.5', sound],
      ['minimax/h3', target],
    ] as const) {
      expect(issue(modelId, clip, { byteLength: 15 * megabyte + 1 })).toMatch(/up to 15 MB/);
      expect(issue(modelId, clip, { byteLength: 15 * megabyte })).toBeNull();
    }
    const video = (width: number, height: number) =>
      issue('bytedance/seedance-2.5', { seconds: [5] }, { width, height });
    expect(video(299, 400)).toMatch(/at least 300 pixels/);
    expect(video(1010, 400)).toMatch(/0\.4 to 2\.5 times/);
    expect(video(1000, 400)).toBeNull();
  });

  it('takes a clip of any length where fal names no limit', () => {
    for (const [modelId, operation] of [
      ['google/gemini-omni-1.2-flash', extend],
      ['google/gemini-omni-1.1-flash', edit],
    ] as const)
      expect(
        inputMediaIssue(falRoute(modelId, operation), operation, measured(source(300))),
      ).toBeNull();
  });
});

describe('Files that fal would refuse', () => {
  type Facts = Partial<MeasuredInput>;
  const px = (width: number, height: number): Facts => ({ width, height });
  const mb = (value: number): Facts => ({ byteLength: Math.floor(value * megabyte) });
  const as = (mediaType: string): Facts => ({ mediaType });
  const [webm, mov] = [as('video/webm'), as('video/quicktime')];
  const [frame, first, source] = ['firstFrame', 'references[0].asset', 'sourceVideo'];
  const issue = (
    modelId: string,
    operation: Operation,
    path: string,
    facts: Facts,
    args: GenerateInput['input'] = {},
  ) => {
    const type = facts.mediaType?.split('/')[0] ?? (path === source ? 'video' : 'image');
    const file = {
      path,
      type,
      mediaType: { image: 'image/png', video: 'video/mp4', audio: 'audio/wav' }[type],
      byteLength: 1_000,
      ...facts,
    } as MeasuredInput;
    return inputMediaIssue(falRoute(modelId, operation), operation, [file], args)?.message ?? null;
  };

  const klingFrames: [string, Operation, string][] = [
    ['kling/kling-4.0', 'image-to-video', frame],
    ['kling/kling-4.0', 'image-to-video', 'keyframes[0].image'],
    ['kling/kling-4.0', 'reference-to-video', first],
    ['kling/kling-4.0-flash', 'image-to-video', frame],
    ['kling/kling-4.0-flash', 'video-edit', 'elements[0].images[0]'],
    ['kling/kling-4.5-preview', 'image-to-video', 'lastFrame'],
    ['kling/kling-image-4.0', 'image-edit', first],
  ];
  const klingClips: [string, Operation, string][] = [
    ['kling/kling-4.0', 'video-edit', source],
    ['kling/kling-4.0', 'reference-to-video', 'elements[0].video'],
    ['kling/kling-4.0-flash', 'video-edit', source],
    ['kling/kling-4.0-flash', 'reference-to-video', first],
  ];
  const clip = (facts: Facts): Facts => ({ mediaType: 'video/mp4', ...facts });

  it.each<[string, Operation, string, Facts, Facts]>([
    ...klingFrames.flatMap(
      ([modelId, operation, path]): [string, Operation, string, Facts, Facts][] => [
        [modelId, operation, path, px(299, 299), px(300, 300)],
        [modelId, operation, path, px(3000, 1000), px(2500, 1000)],
        [modelId, operation, path, px(399, 1000), px(400, 1000)],
        [modelId, operation, path, mb(30.1), mb(30)],
      ],
    ),
    ...klingClips.flatMap(
      ([modelId, operation, path]): [string, Operation, string, Facts, Facts][] => [
        [modelId, operation, path, clip(px(854, 480)), clip(px(700, 700))],
        [modelId, operation, path, clip(px(4554, 2000)), clip(px(4553, 2000))],
        [modelId, operation, path, clip(px(1800, 710)), clip(px(1775, 710))],
      ],
    ),
    ...['2.5', '2.5-flash', '2.6'].flatMap(
      (version): [string, Operation, string, Facts, Facts][] => [
        [`bytedance/seedance-${version}`, 'reference-to-video', first, webm, mov],
        [
          `bytedance/seedance-${version}`,
          'reference-to-video',
          first,
          as('audio/ogg'),
          as('audio/mpeg'),
        ],
        [`bytedance/seedance-${version}`, 'image-to-video', frame, mb(30.1), mb(30)],
      ],
    ),
    ['bytedance/seedance-2.0', 'reference-to-video', first, webm, mov],
    ['bytedance/seedance-2.0', 'reference-to-video', first, as('audio/mp4'), as('audio/wav')],
    ['bytedance/seedance-2.0', 'reference-to-video', first, clip(mb(50.1)), clip(mb(50))],
    // The page says "~480p", so every size with that name passes.
    ['bytedance/seedance-2.0', 'reference-to-video', first, clip(px(640, 360)), clip(px(640, 480))],
    ['bytedance/seedance-2.0-mini', 'image-to-video', 'lastFrame', mb(30.1), mb(30)],
    ['bytedance/seedance-2.6', 'video-edit', source, webm, mov],
    ['bytedance/seedance-2.6', 'video-edit', source, px(640, 299), px(640, 300)],
    ['bytedance/seedance-2.6', 'video-extend', source, webm, mov],
    ['bytedance/seedance-2.6', 'video-extend', source, px(1010, 400), px(1000, 400)],
    ['alibaba/happy-horse-1.1', 'image-to-video', frame, px(200, 200), px(300, 300)],
    ['alibaba/happy-horse-1.1', 'image-to-video', frame, px(1010, 400), px(1000, 400)],
    ['alibaba/happy-horse-1.1', 'image-to-video', frame, mb(20.1), mb(20)],
    ['alibaba/happy-horse-1.1', 'reference-to-video', first, px(399, 900), px(400, 9000)],
    ['alibaba/happy-horse-1.1', 'reference-to-video', first, mb(20.1), mb(20)],
    ['alibaba/happy-wan', 'reference-to-video', first, as('audio/ogg'), as('audio/mpeg')],
    [
      'alibaba/happy-wan',
      'video-edit',
      first,
      { ...as('audio/wav'), ...mb(15.1) },
      { ...as('audio/wav'), ...mb(15) },
    ],
    ['bfl/flux-3-video', 'video-edit', source, webm, mov],
    ['bfl/flux-3-video', 'video-extend', source, mb(50.1), mb(50)],
    ['bfl/flux-3-image', 'image-edit', first, px(255, 900), px(256, 9000)],
    ['xai/grok-imagine-video', 'video-extend', source, webm, mov],
    ['minimax/h3-image', 'image-edit', first, px(127, 900), px(128, 900)],
    ['minimax/h3-image-highspeed', 'image-edit', first, px(8193, 900), px(8192, 900)],
    // The maker recommends sides of 384 to 2,048 pixels. It does not refuse others.
    ['fal/qwen-image-3', 'image-edit', first, mb(10.1), px(3024, 4032)],
    ['fal/qwen-image-3', 'image-edit', first, mb(10.1), px(320, 240)],
    ['google/nano-banana-pro', 'image-edit', first, px(10_000, 9_000), px(10_000, 8_947)],
    ['bytedance/seed-audio-1.5', 'image-to-audio', first, px(299, 299), px(300, 300)],
    ['bytedance/seed-audio-1.5', 'image-to-audio', first, px(6001, 3000), px(6000, 3000)],
    ['bytedance/seed-audio-1.5', 'image-to-audio', first, px(1010, 400), px(1000, 400)],
    ['bytedance/seed-audio-1.5', 'image-to-audio', first, mb(10.1), mb(10)],
    ['bytedance/seed-audio-1.5', 'voice-cloning', first, as('audio/mp4'), as('audio/mpeg')],
    [
      'bytedance/seed-audio-1.5',
      'audio-separation',
      first,
      { ...as('audio/wav'), ...mb(90.1) },
      { ...as('audio/wav'), ...mb(90) },
    ],
    ['bytedance/seed-audio-1.5', 'audio-separation', first, as('audio/flac'), as('audio/mpeg')],
    ['bytedance/seed-audio-1.5', 'video-dubbing', source, webm, mov],
    ['bytedance/seed-audio-1.5', 'video-dubbing', source, px(470, 360), px(480, 360)],
    ['bytedance/seed-audio-1.5', 'video-translation', source, px(3840, 2160), px(1920, 1080)],
    ['bytedance/seed-audio-1.5', 'video-translation', source, px(1240, 480), px(1200, 480)],
  ])('%s %s, %s: %j', (modelId, operation, path, refused, taken) => {
    expect(issue(modelId, operation, path, refused)).toMatch(/^fal takes /);
    expect(issue(modelId, operation, path, taken)).toBeNull();
    // A file that could not be measured passes.
    expect(issue(modelId, operation, path, taken.mediaType ? as(taken.mediaType) : {})).toBeNull();
  });

  it('adds up the size of the Seedance 2.0 videos', () => {
    const operation = 'reference-to-video';
    const total = (...sizes: number[]) =>
      inputMediaIssue(
        falRoute('bytedance/seedance-2.0', operation),
        operation,
        sizes.map((size, index) => ({
          path: `references[${index}].asset`,
          type: 'video',
          mediaType: 'video/mp4',
          byteLength: size * megabyte,
          durationSeconds: 5,
        })),
      )?.message ?? null;
    expect(total(30, 21)).toMatch(/50 MB .* in total.* 51 MB/);
    expect(total(30, 20)).toBeNull();
  });

  it.each(['bytedance/seedream-5.0-pro', 'bytedance/seedream-5.0-flash'])(
    'needs a see-through picture for a transparent %s edit',
    (modelId) => {
      const picture = (facts: Facts, background = 'transparent') =>
        issue(modelId, 'image-edit', first, facts, { background });
      for (const facts of [as('image/jpeg'), { hasAlpha: false }])
        expect(picture(facts)).toMatch(/^fal needs .* transparen/);
      for (const facts of [{ hasAlpha: true }, {}, as('image/webp')])
        expect(picture(facts)).toBeNull();
      expect(picture(as('image/jpeg'), 'opaque')).toBeNull();
    },
  );

  it('needs a Nano Banana 3 mask of the size of the first picture', () => {
    const masked = (mask: Facts) =>
      inputMediaIssue(falRoute('google/nano-banana-3', 'image-edit'), 'image-edit', [
        { path: first, type: 'image', mediaType: 'image/jpeg', byteLength: 1, ...px(1200, 800) },
        { path: 'mask', type: 'image', mediaType: 'image/png', byteLength: 1, ...mask },
      ])?.message ?? null;
    expect(masked(px(600, 400))).toMatch(/^fal needs a mask .* is 600x400 .* is 1200x800/);
    // The photo may be stored on its side.
    for (const mask of [px(1200, 800), px(800, 1200), {}]) expect(masked(mask)).toBeNull();
  });
});

describe('Prompts as long as fal takes them', () => {
  it.each<[string, Operation, Input, number]>([
    ['meta/muse-video-2', 'text-to-video', {}, 32_000],
    ['meta/muse-video-2', 'image-to-video', { firstFrame: image }, 31_964],
    ['meta/muse-video-2', 'video-extend', { sourceVideo: video }, 32_000],
    ['alibaba/happy-wan', 'text-to-video', {}, 25_000],
    ['alibaba/happy-wan', 'video-edit', { sourceVideo: video }, 25_000],
  ])('%s %s', (modelId, operation, input, most) => {
    const request = { ...parsed(modelId, operation, { ...input, prompt }) };
    const route = falRoute(modelId, operation);
    const deployment = catalog.deployments.find(({ id }) => id === route.deploymentId)!;
    const refused = (length: number) => {
      const long = { ...request, input: { ...request.input, prompt: 'a'.repeat(length) } };
      return [
        validateRouteInput(long, route).some(({ field }) => field === 'input.prompt'),
        createFalAdapter({ env: {} }).preflight!({ input: long, route, deployment }) !== null,
      ];
    };
    expect(refused(most)).toEqual([false, false]);
    expect(refused(most + 1)).toEqual([true, true]);
  });

  it('keeps 20,000 characters for Happy Wan on Pika', () => {
    const route = catalog.routes.find(
      (entry) => entry.adapter === 'pika' && entry.modelId === 'alibaba/happy-wan',
    )!;
    const issues = (length: number) =>
      validateRouteInput(
        parsed('alibaba/happy-wan', 'text-to-video', { prompt: 'a'.repeat(length) }),
        route,
      ).map(({ field }) => field);
    expect(issues(20_000)).toEqual([]);
    expect(issues(20_001)).toEqual(['input.prompt']);
  });
});

describe('What fal is sent', () => {
  it('refuses the keyframe of a stored H3 Max job, which the model no longer takes', () => {
    const route = falRoute('minimax/h3-max', 'reference-to-video');
    const deployment = catalog.deployments.find(({ id }) => id === route.deploymentId)!;
    const input = parsed('minimax/h3-max', 'reference-to-video', { prompt, ...picture });
    const preflight = (more: GenerateInput['input']) =>
      createFalAdapter({ env: {} }).preflight!({
        input: { ...input, input: { ...input.input, ...more } },
        route,
        deployment,
      });
    expect(preflight({ keyframes: [{ image, at: 2 }] })).toMatch(/keyframes/);
    expect(preflight({})).toBeNull();
  });

  it.each<[string, Operation, Input, string, unknown]>([
    [
      'alibaba/wan-3.0',
      'reference-to-video',
      { prompt, references: [reference('document')] },
      'enable_thinking',
      true,
    ],
    ['alibaba/wan-3.0', 'reference-to-video', { prompt, ...picture }, 'enable_thinking', false],
    ['alibaba/wan-3.0', 'text-to-video', seed(-1), 'seed', undefined],
    ['alibaba/wan-3.0', 'text-to-video', seed(0), 'seed', 0],
    ['alibaba/happy-horse-1.1', 'text-to-video', seed(-1), 'seed', undefined],
    ['fal/qwen-image-3', 'text-to-image', seed(-1), 'seed', undefined],
    ['xai/grok-tts', 'text-to-speech', { prompt, voice: 'Orion' }, 'voice', 'orion'],
    ['elevenlabs/turbo-v2.5', 'text-to-speech', { prompt, voice: 'sarah' }, 'voice', 'Sarah'],
    ['elevenlabs/turbo-v2.5', 'text-to-speech', { prompt }, 'voice', 'Rachel'],
    [
      'bytedance/seed-tts-3.0',
      'text-to-speech',
      { prompt, voice: 'multi_male_mpho_v3_uranus_bigtts' },
      'voice',
      'owen_en',
    ],
  ])('%s %s: %j', async (modelId, operation, input, field, value) => {
    expect(fields(modelId, operation, input)).toEqual([]);
    expect((await falAdapter().sent(modelId, operation, input))[field]).toEqual(value);
  });

  it('gets the replacement of an ElevenLabs ID once ElevenLabs has retired it', async () => {
    const voice = async (name: string) =>
      (await falAdapter().sent('elevenlabs/eleven-v4', 'text-to-speech', { prompt, voice: name }))
        .voice;
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T23:59:59Z') });
    try {
      expect(await voice('Harry')).toBe('SOYHLrjzK2X1ezoPC6cr');
      expect(await voice('Bella')).toBe('hpp4J3VqNfWAUOO0d1Us');
      expect(await voice('JBFqnCBsd6RMkjVDRZzb')).toBe('JBFqnCBsd6RMkjVDRZzb');
      vi.setSystemTime(new Date('2026-12-31T00:00:00Z'));
      expect(await voice('Harry')).toBe('10NkTYmU7tSz3Kkl3Lex');
      expect(await voice('Bella')).toBe('dsigZNN9uZvzbZVKvb6a');
      expect(await voice('JBFqnCBsd6RMkjVDRZzb')).toBe('6WwXjDDEMyNmFG95zycZ');
      // fal looks up its own names, and any other ID belongs to the caller.
      expect(await voice('george')).toBe('George');
      expect(await voice('someOtherVoiceId1234')).toBe('someOtherVoiceId1234');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['N2lVS1w4EtoT3dr4eOWO', 'fs2OqxduwXgp9foh2xjK'])(
    'refuses the ElevenLabs ID %s, which was Callum',
    (voice) => {
      for (const modelId of ['elevenlabs/eleven-v4', 'elevenlabs/turbo-v2.5'])
        expect(falAdapter().preflight(modelId, 'text-to-speech', { prompt, voice })).toMatch(
          `does not have the voice ${voice}`,
        );
    },
  );

  it('refuses a BytePlus voice that fal has under no name', () => {
    expect(
      falAdapter().preflight('bytedance/seed-tts-3.0', 'text-to-speech', {
        prompt,
        voice: 'multi_male_unknown_v3_uranus_bigtts',
      }),
    ).toMatch(/fal has no match for this BytePlus voice/);
  });
});

/** A PNG with unfiltered rows, enough to try each way of storing what is see-through. */
function png(
  [width, height, depth, colorType, interlaced = 0]: number[],
  rows: number[][],
  extra: [string, number[]][] = [],
) {
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width!, 0);
  header.writeUInt32BE(height!, 4);
  header.set([depth!, colorType!, 0, 0, interlaced], 8);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    ...extra.map(([type, data]) => chunk(type, Buffer.from(data))),
    chunk('IDAT', deflateSync(Buffer.from(rows.flat()))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('A mask for fal, which edits what is white and keeps what is black', () => {
  const edit = { prompt, ...picture, mask: image };
  const models = [
    'openai/gpt-image-2',
    'openai/gpt-image-2.5-flare',
    'openai/gpt-image-2.6-sunburst',
    'google/nano-banana-3',
  ];
  const [clear, solid] = [
    [9, 9, 9, 0],
    [9, 9, 9, 255],
  ];
  const mask = async (file: Buffer, modelId = models[0]!) =>
    String((await falAdapter(file).sent(modelId, 'image-edit', edit)).mask_url);
  /** The gray values of the picture in a data URI that we made. */
  const pixels = (url: string) => {
    const bytes = Buffer.from(url.replace('data:image/png;base64,', ''), 'base64');
    const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    expect([bytes[24], bytes[25], bytes[28]]).toEqual([8, 0, 0]);
    const size = bytes.readUInt32BE(33);
    expect(bytes.readUInt32BE(41 + size)).toBe(crc32(bytes.subarray(37, 41 + size)));
    const raw = inflateSync(bytes.subarray(41, 41 + size));
    return Array.from({ length: height }, (_, y) => [
      ...raw.subarray(y * (width + 1) + 1, (y + 1) * (width + 1)),
    ]);
  };

  it.each(models)('turns see-through into white for %s', async (modelId) => {
    const file = png(
      [2, 2, 8, 6],
      [
        [0, ...clear, ...solid],
        [0, ...solid, ...clear],
      ],
    );
    expect(pixels(await mask(file, modelId))).toEqual([
      [255, 0],
      [0, 255],
    ]);
  });

  it.each<[string, Buffer, number[][]]>([
    // Each row stores the difference from the pixel to the left, above, both, or the nearest.
    [
      'row filters',
      png(
        [2, 5, 8, 4],
        [
          [1, 5, 255, 0, 1],
          [2, 0, 1, 0, 0],
          [3, 0, 255, 0, 128],
          [4, 0, 1, 0, 0],
          [0, 5, 0, 5, 255],
        ],
      ),
      [
        [0, 255],
        [255, 255],
        [0, 0],
        [255, 255],
        [255, 0],
      ],
    ],
    ['16 bits', png([2, 1, 16, 4], [[0, 1, 1, 255, 255, 1, 1, 0, 0]]), [[0, 255]]],
    [
      'a palette',
      png(
        [4, 1, 2, 3],
        [[0, 0b00011011]],
        [
          ['PLTE', Array<number>(12).fill(7)],
          ['tRNS', [255, 0]],
        ],
      ),
      [[0, 255, 0, 0]],
    ],
    [
      'one see-through color',
      png([2, 1, 8, 2], [[0, 1, 2, 3, 1, 2, 4]], [['tRNS', [0, 1, 0, 2, 0, 4]]]),
      [[0, 255]],
    ],
    [
      'interlaced rows',
      png(
        [2, 2, 8, 6, 1],
        [
          [0, ...clear],
          [0, ...solid],
          [0, ...solid, ...clear],
        ],
      ),
      [
        [255, 0],
        [0, 255],
      ],
    ],
  ])('reads %s', async (_name, file, expected) => {
    expect(pixels(await mask(file))).toEqual(expected);
  });

  it('leaves a mask that is already black and white alone', async () => {
    expect(await mask(png([2, 1, 8, 0], [[0, 0, 255]]))).toBe(image.url);
    expect(await mask(png([1, 1, 8, 6], [[0, ...solid]]))).toBe(image.url);
    expect(await mask(Buffer.from('ffd8ffe0', 'hex'))).toBe(image.url);
  });

  it('stops before fal is called when the mask cannot be read', async () => {
    const broken = png([2, 2, 8, 6], [[0, ...clear]]);
    await expect(mask(broken)).rejects.toMatchObject({
      name: 'SubmissionRejected',
      field: 'input.mask',
      verifiedZeroBill: true,
    });
  });
});
