import { describe, expect, it, vi } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, GenerationArguments, Operation } from '@media-router/contracts';
import { parseGenerationRequest, validateRouteInput } from '@media-router/contracts/generation';
import { inputMediaIssue, type MeasuredInput } from '../packages/engine/src/input-media-rules.js';
import { createPikaAdapter } from '../packages/engine/src/pika.js';

type Input = GenerationArguments;
const image = { url: 'https://example.com/a.png' };
const other = { url: 'https://example.com/b.png' };
const references = (count: Partial<Record<'image' | 'video' | 'audio', number>>) =>
  Object.entries(count).flatMap(([type, length]) =>
    Array.from({ length }, () => ({ type, asset: image })),
  ) as Input['references'];

const pikaRoute = (modelId: string) =>
  catalog.routes.find((route) => route.adapter === 'pika' && route.modelId === modelId)!;
/** Defaults are filled in, as they are for a customer. */
const request = (modelId: string, operation: Operation, input: Input): GenerateInput =>
  parseGenerationRequest({ modelId, operation, billing: 'managed', input }) as GenerateInput;

async function sent(modelId: string, operation: Operation, input: Input) {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(new Response(JSON.stringify({ id: 'media_1' }), { status: 200 }));
  const route = pikaRoute(modelId);
  await createPikaAdapter({ env: { PIKA_API_KEY: 'synthetic-key' }, fetch }).submit({
    jobId: '00000000-0000-4000-8000-000000000001',
    route,
    deployment: catalog.deployments.find(({ id }) => id === route.deploymentId)!,
    input: request(modelId, operation, input),
  });
  return JSON.parse(fetch.mock.calls[0]![1]!.body as string) as Record<string, unknown>;
}

describe('Requests that Pika refuses or would not carry out', () => {
  const flare = 'openai/gpt-image-2.5-flare';
  const kling = 'kling/kling-4.0';

  it.each<[string, string, Operation, Input, Input, string, RegExp]>([
    [
      'an ElevenLabs voice name on Eleven v4',
      'elevenlabs/eleven-v4',
      'text-to-speech',
      { prompt: 'Hi', voice: 'George' },
      { prompt: 'Hi', voice: 'declan_sage' },
      'voice',
      /darian.*George/,
    ],
    [
      'a voice name with a typo on Eleven v4',
      'elevenlabs/eleven-v4',
      'text-to-speech',
      { prompt: 'Hi', voice: 'Dariann' },
      { prompt: 'Hi', voice: 'Darian' },
      'voice',
      /darian/,
    ],
    [
      'a cloned voice ID that is too short',
      'elevenlabs/eleven-v4-turbo',
      'text-to-speech',
      { prompt: 'Hi', voice: `voice_${'a'.repeat(31)}` },
      { prompt: 'Hi', voice: `voice_${'a'.repeat(32)}` },
      'voice',
      /does not have this voice/,
    ],
    [
      'more than 12 H3 references',
      'minimax/h3',
      'reference-to-video',
      { prompt: 'a', references: references({ image: 7, video: 3, audio: 3 }) },
      { prompt: 'a', references: references({ image: 6, video: 3, audio: 3 }) },
      'references',
      /at most 12 references/,
    ],
    [
      'the source shape for a Seedream edit',
      'bytedance/seedream-5.0-pro',
      'image-edit',
      { prompt: 'a', references: references({ image: 1 }), aspectRatio: 'source' },
      { prompt: 'a', references: references({ image: 1 }) },
      'aspectRatio',
      /Choose a shape/,
    ],
    [
      'automatic quality on GPT Image 2.5',
      flare,
      'text-to-image',
      { prompt: 'a', quality: 'auto' },
      { prompt: 'a' },
      'quality',
      /low, medium, high, xhigh or max/,
    ],
    [
      'two opening pictures',
      kling,
      'image-to-video',
      { firstFrame: image, keyframes: [{ image: other, at: 'start' }] },
      { firstFrame: image, keyframes: [{ image: other }] },
      'keyframes',
      /one opening picture/,
    ],
    [
      'two closing pictures',
      kling,
      'image-to-video',
      {
        firstFrame: image,
        keyframes: [
          { image: other, at: 'end' },
          { image, at: 'end' },
        ],
      },
      { firstFrame: image, keyframes: [{ image: other, at: 'end' }] },
      'keyframes',
      /one closing picture/,
    ],
  ])('refuses %s', (_, modelId, operation, bad, good, field, message) => {
    const route = pikaRoute(modelId);
    const issues = validateRouteInput(request(modelId, operation, bad), route);
    expect(issues.map((issue) => issue.field)).toEqual([`input.${field}`]);
    expect(issues[0]!.message).toMatch(message);
    expect(validateRouteInput(request(modelId, operation, good), route)).toEqual([]);
  });

  it.each(['google/gemini-omni-1.1-flash', 'xai/grok-imagine-video'])(
    'refuses a resolution for an edit with %s',
    (modelId) => {
      const messages = (input: Input) =>
        validateRouteInput(
          request(modelId, 'video-edit', { prompt: 'a', sourceVideo: image, ...input }),
          pikaRoute(modelId),
        ).map(({ message }) => message);
      expect(messages({ resolution: '720p' })).toContain(
        'Pika keeps the resolution of the source video for this edit. Leave resolution out.',
      );
      expect(messages({})).toEqual([]);
    },
  );

  it('still takes automatic quality on GPT Image 2, which has it', () => {
    const auto = request('openai/gpt-image-2', 'text-to-image', { prompt: 'a', quality: 'auto' });
    expect(validateRouteInput(auto, pikaRoute('openai/gpt-image-2'))).toEqual([]);
  });
});

describe('What Pika is sent', () => {
  it.each(['elevenlabs/multilingual-v2', 'elevenlabs/turbo-v2.5'])(
    'gets the ID of a voice that is given by name on %s',
    async (modelId) => {
      const voiceId = async (voice?: string) =>
        (await sent(modelId, 'text-to-speech', { prompt: 'Hi', voice })).voice_id;
      expect(await voiceId('Eldrin')).toBe('6WwXjDDEMyNmFG95zycZ');
      expect(await voiceId('Eddie')).toBe('l7kNoIfnJKPg7779LI2t');
      expect(await voiceId('someOtherVoiceId1234')).toBe('someOtherVoiceId1234');
      expect(await voiceId()).toBe('21m00Tcm4TlvDq8ikWAM');
      await expect(voiceId('NoSuchVoice')).rejects.toThrow(
        /does not have the voice NoSuchVoice.*George.*Eldrin.*voice ID/,
      );
      for (const voice of ['Callum', 'N2lVS1w4EtoT3dr4eOWO', 'fs2OqxduwXgp9foh2xjK'])
        await expect(voiceId(voice)).rejects.toThrow(`does not have the voice ${voice}`);
    },
  );

  it.each(['elevenlabs/multilingual-v2', 'elevenlabs/turbo-v2.5'])(
    'gets the replacement of an old voice on %s once ElevenLabs has retired it',
    async (modelId) => {
      const voiceId = async (voice?: string) =>
        (await sent(modelId, 'text-to-speech', { prompt: 'Hi', voice })).voice_id;
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T23:59:59Z') });
      try {
        for (const voice of ['George', 'JBFqnCBsd6RMkjVDRZzb'])
          expect(await voiceId(voice)).toBe('JBFqnCBsd6RMkjVDRZzb');
        vi.setSystemTime(new Date('2026-12-31T00:00:00Z'));
        for (const voice of ['George', 'george', 'JBFqnCBsd6RMkjVDRZzb', 'Eldrin'])
          expect(await voiceId(voice)).toBe('6WwXjDDEMyNmFG95zycZ');
        expect(await voiceId('Bella')).toBe('dsigZNN9uZvzbZVKvb6a');
        expect(await voiceId()).toBe('21m00Tcm4TlvDq8ikWAM');
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('gets the names of Eleven v4 voices in small letters, as it lists them', async () => {
    const voice = async (name?: string) =>
      (await sent('elevenlabs/eleven-v4', 'text-to-speech', { prompt: 'Hi', voice: name })).voice;
    expect(await voice('Declan_Sage')).toBe('declan_sage');
    expect(await voice()).toBe('darian');
  });

  it('gets the first and the last Kling keyframe in the fields for them', async () => {
    const middle = { url: 'https://example.com/middle.png' };
    const body = await sent('kling/kling-4.0', 'image-to-video', {
      keyframes: [{ image, at: 'start' }, { image: middle }, { image: other, at: 'end' }],
    });
    expect(body).toMatchObject({
      image_url: image.url,
      middle_frame_urls: [middle.url],
      last_frame_url: other.url,
    });
  });
});

describe('Files that Pika refuses', () => {
  const clip = (path: string, value: Partial<MeasuredInput> = {}): MeasuredInput => ({
    path,
    type: 'video',
    mediaType: 'video/mp4',
    byteLength: 1_000_000,
    ...value,
  });
  const picture = (path: string, value: Partial<MeasuredInput> = {}) =>
    clip(path, { type: 'image', mediaType: 'image/png', ...value });
  const sound = (path: string, value: Partial<MeasuredInput> = {}) =>
    clip(path, { type: 'audio', mediaType: 'audio/mpeg', ...value });
  const seconds = (durationSeconds: number) => ({ durationSeconds });
  const size = (width: number, height: number) => ({ width, height });
  const megabytes = (count: number) => ({ byteLength: count * 1024 * 1024 });
  const jpeg = { mediaType: 'image/jpeg' };
  const source = 'sourceVideo';
  const element = 'elements[0].video';
  const [first, second] = ['references[0].asset', 'references[1].asset'];

  const [toVideo, edit, extend] = ['reference-to-video', 'video-edit', 'video-extend'] as const;
  type Row = [string, string, Operation, MeasuredInput[], MeasuredInput[]];
  const seedance20 = ['', '-fast', '-mini'].flatMap((variant): Row[] => {
    const modelId = `bytedance/seedance-2.0${variant}`;
    const clips = (last: number) => [clip(first, seconds(8)), clip(second, seconds(last))];
    return [
      ['16 seconds of video', modelId, toVideo, clips(8), clips(7)],
      ['long audio', modelId, toVideo, [sound(first, seconds(16))], [sound(first, seconds(15))]],
    ];
  });
  const seedance25 = ['2.5', '2.5-flash', '2.6'].flatMap((version) =>
    [toVideo, edit, extend].map((operation): Row => {
      const path = operation === toVideo ? first : source;
      return [
        'a long video',
        `bytedance/seedance-${version}`,
        operation,
        [clip(path, seconds(31))],
        [clip(path, seconds(30))],
      ];
    }),
  );
  const masks = ['2', '2.5-sunburst', '2.5-flare'].map((version): Row => [
    'a JPEG mask',
    `openai/gpt-image-${version}`,
    'image-edit',
    [picture('mask', jpeg)],
    [picture('mask'), picture(first, jpeg)],
  ]);

  it.each<Row>([
    [
      'a 720p element video',
      'kling/kling-4.0',
      toVideo,
      [clip(element, size(1280, 720))],
      [clip(element, size(1920, 1080))],
    ],
    [
      'a very wide element video',
      'kling/kling-4.0',
      toVideo,
      [clip(element, size(2560, 1080))],
      [clip(element, size(1080, 1920))],
    ],
    [
      'an element picture over 10 MB',
      'kling/kling-4.0',
      toVideo,
      [picture('elements[0].images[0]', megabytes(11))],
      [picture('elements[0].images[0]', megabytes(10))],
    ],
    [
      'a long source video',
      'google/gemini-omni-1.1-flash',
      edit,
      [clip(source, seconds(11))],
      [clip(source, seconds(10))],
    ],
    ...seedance20,
    ...seedance25,
    [
      'a source and a reference over 30 seconds',
      'bytedance/seedance-2.6',
      edit,
      [clip(source, seconds(20)), clip(first, seconds(11))],
      [clip(source, seconds(20)), clip(first, seconds(10))],
    ],
    [
      'a small video',
      'bytedance/seedance-2.6',
      toVideo,
      [clip(first, size(640, 480))],
      [clip(first, size(854, 480))],
    ],
    [
      'a very wide video',
      'bytedance/seedance-2.5',
      toVideo,
      [clip(first, size(2600, 1000))],
      [clip(first, size(2500, 1000))],
    ],
    [
      'audio over 15 MB, but not a very wide video',
      'bytedance/seedance-2.5-flash',
      toVideo,
      [sound(first, megabytes(16))],
      [sound(first, megabytes(15)), clip(second, size(2600, 1000))],
    ],
    [
      '16 seconds of video',
      'minimax/h3',
      toVideo,
      [clip(first, seconds(10)), clip(second, seconds(6))],
      [clip(first, seconds(10)), clip(second, seconds(5))],
    ],
    [
      'a short video',
      'alibaba/happy-wan',
      toVideo,
      [clip(first, seconds(1))],
      [clip(first, seconds(2))],
    ],
    [
      'a long source video',
      'alibaba/happy-wan-prime',
      extend,
      [clip(source, seconds(46))],
      [clip(source, seconds(45))],
    ],
    [
      'a source and a reference over 45 seconds',
      'alibaba/happy-wan',
      edit,
      [clip(source, seconds(40)), clip(first, seconds(6))],
      [clip(source, seconds(40)), clip(first, seconds(5))],
    ],
    [
      '46 seconds of audio',
      'alibaba/happy-wan',
      edit,
      [sound(first, seconds(23)), sound(second, seconds(23))],
      [sound(first, seconds(23)), sound(second, seconds(22))],
    ],
    [
      '31 seconds of video',
      'meta/muse-video-2',
      edit,
      [clip(source, seconds(16)), clip(first, seconds(15))],
      [clip(source, seconds(16)), clip(first, seconds(14))],
    ],
    [
      'a short video',
      'meta/muse-video-2',
      edit,
      [clip(source, seconds(3))],
      [clip(source, seconds(4))],
    ],
    [
      'a 1080p video',
      'meta/muse-video-2',
      extend,
      [clip(source, size(1920, 1080))],
      [clip(source, size(1680, 720))],
    ],
    [
      'a 480p video',
      'meta/muse-video-2',
      extend,
      [clip(source, size(854, 480))],
      [clip(source, size(720, 720))],
    ],
    ...masks,
    [
      'a frame over 24 MB',
      'pika/h3-flex',
      'image-to-video',
      [picture('firstFrame', megabytes(25))],
      [picture('firstFrame', megabytes(24))],
    ],
    [
      'a frame over 40 million pixels',
      'pika/h3-flex',
      'image-to-video',
      [picture('lastFrame', size(8001, 5000))],
      [picture('lastFrame', size(8000, 5000))],
    ],
    [
      'a very wide reference',
      'pika/h3-flex',
      toVideo,
      [picture(first, size(4100, 1000))],
      [picture(first, { ...size(4000, 1000), ...megabytes(50) })],
    ],
  ])('refuses %s: %s %s', (_, modelId, operation, bad, good) => {
    const route = pikaRoute(modelId);
    expect(inputMediaIssue(route, operation, bad)?.message).toMatch(/^Pika takes /);
    expect(inputMediaIssue(route, operation, good)).toBeNull();
  });
});
