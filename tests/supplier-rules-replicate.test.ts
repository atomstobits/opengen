import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerateInput } from '@media-router/contracts';
import { parseGenerationRequest, validateRouteInput } from '@media-router/contracts/generation';
import { inputMediaIssue, type MeasuredInput } from '../packages/engine/src/input-media-rules.js';
import { createReplicateAdapter } from '../packages/engine/src/replicate.js';
import { megabyte } from '../packages/engine/src/units.js';

const image = { url: 'https://assets.example.com/a.png' };
const other = { url: 'https://assets.example.com/b.png' };
const video = { url: 'https://assets.example.com/a.mp4' };
const audio = { url: 'https://assets.example.com/a.mp3' };
const references = (...types: ('image' | 'video' | 'audio')[]) =>
  types.map((type) => ({ type, asset: { image, video, audio }[type] }));

const routeFor = (modelId: string, operation: string) =>
  catalog.routes.find(
    (route) =>
      route.adapter === 'replicate' &&
      route.modelId === modelId &&
      route.operations.includes(operation as GenerateInput['operation']),
  )!;

/** Parsed as the API parses it, so the defaults are filled in. */
function context(modelId: string, operation: string, input: Record<string, unknown>) {
  const route = routeFor(modelId, operation);
  return {
    jobId: '00000000-0000-4000-8000-000000000101',
    route,
    deployment: catalog.deployments.find(({ id }) => id === route.deploymentId)!,
    input: parseGenerationRequest({ modelId, operation, billing: 'managed', input }),
  };
}

const sent: Record<string, unknown>[] = [];
const adapter = createReplicateAdapter({
  env: { REPLICATE_API_TOKEN: 'rep-test' },
  storeOutput: async () => ({ url: 'https://assets.example.com/out' }),
  fetch: async (_url, init) => {
    sent.push((JSON.parse(String(init?.body)) as { input: Record<string, unknown> }).input);
    return Response.json({ id: 'prediction' });
  },
});

function bodyFor(modelId: string, operation: string, input: Record<string, unknown>) {
  return bodyOf(context(modelId, operation, input));
}
async function bodyOf(value: ReturnType<typeof context>, measuredInputs?: MeasuredInput[]) {
  expect(validateRouteInput(value.input, value.route)).toEqual([]);
  await adapter.submit({ ...value, measuredInputs });
  return sent.at(-1)!;
}

const prompt = 'A boat on a lake';
const chinese = '雨';

describe('Requests that Replicate would refuse, change or partly ignore', () => {
  it.each([
    [
      'Seedance 2.0 prompt length',
      'bytedance/seedance-2.0',
      'text-to-video',
      { prompt: 'a'.repeat(4001) },
      { prompt: 'a'.repeat(4000) },
      'prompt',
      /4,000/,
    ],
    [
      'Seedance 2.0 Fast prompt length',
      'bytedance/seedance-2.0-fast',
      'image-to-video',
      { prompt: 'a'.repeat(4001), firstFrame: image },
      { prompt: 'a'.repeat(4000), firstFrame: image },
      'prompt',
      /4,000/,
    ],
    [
      'Seedance 2.0 Mini prompt length',
      'bytedance/seedance-2.0-mini',
      'reference-to-video',
      { prompt: 'a'.repeat(4001), references: references('image') },
      { prompt: 'a'.repeat(4000), references: references('image') },
      'prompt',
      /4,000/,
    ],
    [
      'H3 Lite audio alone',
      'minimax/h3-lite',
      'reference-to-video',
      { prompt, references: references('audio') },
      { prompt, references: references('audio', 'video') },
      'references',
      /together with an image or a video/,
    ],
    [
      'H3 Highspeed audio alone',
      'minimax/h3-highspeed',
      'reference-to-video',
      { prompt, references: references('audio', 'audio') },
      { prompt, references: references('audio', 'image') },
      'references',
      /together with an image or a video/,
    ],
    [
      'Kling 4.0 prompt that is not in English',
      'kling/kling-4.0',
      'text-to-video',
      { prompt: chinese.repeat(11_001) },
      { prompt: chinese.repeat(11_000) },
      'prompt',
      /11,000/,
    ],
    [
      'Kling 4.0 prompt in two languages',
      'kling/kling-4.0',
      'image-to-video',
      { prompt: 'a'.repeat(13_001) + chinese.repeat(5_500), firstFrame: image },
      { prompt: 'a'.repeat(13_000) + chinese.repeat(5_500), firstFrame: image },
      'prompt',
      /11,000/,
    ],
    [
      'Kling 4.0 prompt in Chinese',
      'kling/kling-4.0',
      'reference-to-video',
      { prompt: chinese.repeat(12_000), references: references('image') },
      { prompt: '“café” '.repeat(3_700), references: references('image') },
      'prompt',
      /11,000/,
    ],
    [
      'Wan 3 seed',
      'alibaba/wan-3.0',
      'text-to-video',
      { prompt, seed: 2_147_483_648 },
      { prompt, seed: 2_147_483_647, aspectRatio: '9:16' },
      'seed',
      /2,147,483,647/,
    ],
    [
      'Wan 3 Prime seed',
      'alibaba/wan-3.0-prime',
      'image-to-video',
      { prompt, seed: 3_000_000_000, firstFrame: image },
      { prompt, seed: 0, firstFrame: image },
      'seed',
      /2,147,483,647/,
    ],
    [
      'Qwen Image 3 Pro seed',
      'alibaba/qwen-image-3.0-pro',
      'image-edit',
      { prompt, seed: 2_147_483_648, references: references('image') },
      { prompt, seed: 2_147_483_647, references: references('image') },
      'seed',
      /2,147,483,647/,
    ],
    [
      'Wan 3 shape with a first frame',
      'alibaba/wan-3.0',
      'image-to-video',
      { prompt, firstFrame: image, aspectRatio: '9:16' },
      { prompt, firstFrame: image, aspectRatio: 'auto' },
      'aspectRatio',
      /shape of the first frame/,
    ],
    [
      'Wan 3 Prime shape with a first frame',
      'alibaba/wan-3.0-prime',
      'image-to-video',
      { prompt, firstFrame: image, aspectRatio: '16:9' },
      { prompt, firstFrame: image },
      'aspectRatio',
      /shape of the first frame/,
    ],
    [
      'Grok Imagine Image 2 shape of an edit',
      'xai/grok-imagine-image-2.0',
      'image-edit',
      { prompt, references: references('image'), aspectRatio: '16:9' },
      { prompt, references: references('image'), aspectRatio: 'source' },
      'aspectRatio',
      /shape of the source image/,
    ],
    [
      'Grok Imagine Video resolution of an edit',
      'xai/grok-imagine-video',
      'video-edit',
      { prompt, sourceVideo: video, resolution: '720p' },
      { prompt, sourceVideo: video },
      'resolution',
      /resolution of the source video/,
    ],
    [
      'Omni 1.1 shape of an edit',
      'google/gemini-omni-1.1-flash',
      'video-edit',
      { prompt, sourceVideo: video, aspectRatio: '9:16' },
      { prompt, sourceVideo: video },
      'aspectRatio',
      /shape of the source video/,
    ],
    [
      'Kling 4.0 automatic shape from text',
      'kling/kling-4.0',
      'text-to-video',
      { prompt, aspectRatio: 'auto' },
      { prompt },
      'aspectRatio',
      /16:9, 9:16, 1:1 or 21:9/,
    ],
    [
      'Kling 4.0 automatic shape from references',
      'kling/kling-4.0',
      'reference-to-video',
      { prompt, references: references('image'), aspectRatio: 'auto' },
      { prompt, references: references('image'), aspectRatio: '21:9' },
      'aspectRatio',
      /16:9, 9:16, 1:1 or 21:9/,
    ],
    [
      'Nano Banana 2.1 automatic shape from text',
      'google/nano-banana-2.1',
      'text-to-image',
      { prompt, aspectRatio: 'auto' },
      { prompt },
      'aspectRatio',
      /1:1 or 16:9/,
    ],
  ] as const)('%s', (_name, modelId, operation, bad, good, field, message) => {
    const refused = context(modelId, operation, bad);
    const issue = validateRouteInput(refused.input, refused.route).find((entry) =>
      entry.message.startsWith('Replicate '),
    );
    expect(issue?.field).toBe(`input.${field}`);
    expect(issue?.message).toMatch(message);
    const taken = context(modelId, operation, good);
    expect(validateRouteInput(taken.input, taken.route)).toEqual([]);
    expect(adapter.preflight!(taken)).toBeNull();
  });

  it('takes audio alone on H3, whose page does not forbid it', () => {
    const { input, route } = context('minimax/h3', 'reference-to-video', {
      prompt,
      references: references('audio'),
    });
    expect(validateRouteInput(input, route)).toEqual([]);
  });

  it('still lets Nano Banana 2.1 follow the picture that it edits', async () => {
    const edit = { prompt, references: references('image'), aspectRatio: 'auto' };
    expect(await bodyFor('google/nano-banana-2.1', 'image-edit', edit)).toMatchObject({
      aspect_ratio: 'match_input_image',
    });
  });
});

describe('Files that Replicate would refuse', () => {
  type File = Partial<MeasuredInput>;
  const clip = (durationSeconds: number, more: File = {}): File => ({
    type: 'video',
    mediaType: 'video/mp4',
    width: 1280,
    height: 720,
    durationSeconds,
    ...more,
  });
  const sound = (durationSeconds: number): File => ({
    type: 'audio',
    mediaType: 'audio/mpeg',
    durationSeconds,
  });
  const picture = (path: string, width: number, height: number, more: File = {}): File => ({
    path,
    type: 'image',
    mediaType: 'image/png',
    width,
    height,
    ...more,
  });
  const source = (durationSeconds: number, mediaType = 'video/mp4') =>
    clip(durationSeconds, { path: 'sourceVideo', mediaType });
  const issueFor = (modelId: string, operation: string, files: readonly File[]) =>
    inputMediaIssue(
      routeFor(modelId, operation),
      operation as GenerateInput['operation'],
      files.map((file, index) => ({
        path: `references[${index}].asset`,
        type: 'video',
        mediaType: 'video/mp4',
        byteLength: 1_000_000,
        ...file,
      })),
    );

  const grok = 'xai/grok-imagine-video';
  const kling = 'kling/kling-4.0';
  const r2v = 'reference-to-video';
  it.each([
    ['Grok edit length', grok, 'video-edit', [source(9)], [source(8.7)], /8\.7 seconds/],
    ['Grok extend, short', grok, 'video-extend', [source(1.5)], [source(2)], /at least 2 seconds/],
    ['Grok extend, long', grok, 'video-extend', [source(16)], [source(15)], /at most 15 seconds/],
    [
      'Grok extend, format',
      grok,
      'video-extend',
      [source(5, 'video/quicktime')],
      [source(5)],
      /as MP4/,
    ],
    ...['bytedance/seedance-2.0', 'bytedance/seedance-2.0-fast', 'bytedance/seedance-2.0-mini'].map(
      (modelId) => [
        `${modelId} clips`,
        modelId,
        r2v,
        [clip(8), clip(8)],
        [clip(8), clip(7)],
        /15 seconds of video in total/,
      ],
    ),
    [
      'Seedance 2.0 sound',
      'bytedance/seedance-2.0',
      r2v,
      [sound(8), sound(8)],
      [sound(8), sound(7), clip(15)],
      /15 seconds of audio in total/,
    ],
    [
      'Seedance 2.5 clips',
      'bytedance/seedance-2.5',
      r2v,
      [clip(20), clip(11)],
      [clip(20), clip(10)],
      /30 seconds of video in total/,
    ],
    [
      'Seedance 2.5 sound',
      'bytedance/seedance-2.5',
      r2v,
      [sound(20), sound(11)],
      [sound(20), sound(10), clip(30)],
      /30 seconds of audio in total/,
    ],
    ...['minimax/h3', 'minimax/h3-lite', 'minimax/h3-highspeed'].map((modelId) => [
      `${modelId} clips`,
      modelId,
      r2v,
      [clip(10), clip(6)],
      [clip(10), clip(5)],
      /15 seconds of video in total/,
    ]),
    ['Kling 4.0 clips', kling, r2v, [clip(20), clip(11)], [clip(20), clip(10)], /30 seconds of/],
    ['Kling 4.0 short clip', kling, r2v, [clip(2)], [clip(3)], /at least 3 seconds/],
    [
      'Kling 4.0 clip format',
      kling,
      r2v,
      [clip(5, { mediaType: 'video/webm' })],
      [clip(5, { mediaType: 'video/quicktime' })],
      /as MP4 or MOV/,
    ],
    [
      'Kling 4.0 small clip',
      kling,
      r2v,
      [clip(5, { width: 854, height: 480 })],
      [clip(5, { width: 1244, height: 700 })],
      /at least 700 pixels/,
    ],
    [
      'Kling 4.0 large clip',
      kling,
      r2v,
      [clip(5, { width: 4554, height: 2160 })],
      [clip(5, { width: 4553, height: 2160 })],
      /at most 4,553 pixels/,
    ],
    [
      'Kling 4.0 frame format',
      kling,
      'image-to-video',
      [picture('firstFrame', 1280, 720, { mediaType: 'image/webp' })],
      [picture('firstFrame', 1280, 720, { mediaType: 'image/jpeg' })],
      /as JPEG or PNG/,
    ],
    [
      'Kling 4.0 frame size',
      kling,
      'image-to-video',
      [picture('lastFrame', 500, 299)],
      [picture('lastFrame', 500, 300)],
      /at least 300 pixels/,
    ],
    [
      'Kling 4.0 frame shape',
      kling,
      'image-to-video',
      [picture('keyframes[0].image', 1501, 600)],
      [picture('keyframes[0].image', 1500, 600)],
      /0\.4 to 2\.5 times/,
    ],
    ...['firstFrame', 'lastFrame'].flatMap((path) =>
      (
        [
          [[299, 400], [300, 400], /at least 300 pixels/],
          [[1001, 400], [1000, 400], /0\.4 to 2\.5 times/],
          [[400, 1001], [400, 1000], /0\.4 to 2\.5 times/],
        ] as const
      ).map(([bad, good, message]) => [
        `Kling 4.5 Preview ${path} ${bad.join('x')}`,
        'kling/kling-4.5-preview',
        'image-to-video',
        [picture(path, ...bad)],
        // Replicate itself turns a WebP into a PNG.
        [picture(path, ...good, { mediaType: 'image/webp' })],
        message,
      ]),
    ),
    ...(
      [
        ['kling/kling-4.5-preview', 30],
        ['alibaba/wan-3.0', 10],
        ['alibaba/wan-3.0-prime', 10],
      ] as const
    ).map(([modelId, limit]) => [
      `${modelId} frame bytes`,
      modelId,
      'image-to-video',
      [picture('firstFrame', 1280, 720, { byteLength: limit * megabyte + 1 })],
      [picture('firstFrame', 1280, 720, { byteLength: limit * megabyte })],
      new RegExp(`up to ${limit} MB`),
    ]),
    [
      'Kling 4.0 reference shape',
      kling,
      r2v,
      [picture('references[0].asset', 200, 501)],
      [picture('references[0].asset', 200, 500, { mediaType: 'image/webp' })],
      /0\.4 to 2\.5 times/,
    ],
  ] as [string, string, string, File[], File[], RegExp][])(
    '%s',
    (_name, modelId, operation, bad, good, message) => {
      expect(issueFor(modelId, operation, bad)?.message).toMatch(message);
      expect(issueFor(modelId, operation, good)).toBeNull();
    },
  );
});

describe('What Replicate is sent', () => {
  const kling = (input: Record<string, unknown>) =>
    context('kling/kling-4.0', 'image-to-video', { prompt, ...input });
  const third = { url: 'https://assets.example.com/c.png' };

  it('puts a Kling 4.0 keyframe where the customer asked for it', async () => {
    const send = (input: Record<string, unknown>) =>
      bodyFor('kling/kling-4.0', 'image-to-video', { prompt, ...input });
    const end = await send({ firstFrame: image, keyframes: [{ image: other, at: 'end' }] });
    expect(end).toMatchObject({ start_image: image.url, end_image: other.url });
    expect(end).not.toHaveProperty('middle_images');
    expect(
      await send({
        keyframes: [{ image, at: 'start' }, { image: other }, { image: third, at: 'end' }],
      }),
    ).toMatchObject({
      start_image: image.url,
      middle_images: [other.url],
      end_image: third.url,
    });
    const middle = await send({ firstFrame: image, keyframes: [{ image: other }] });
    expect(middle).toMatchObject({ middle_images: [other.url] });
    expect(middle).not.toHaveProperty('end_image');
  });

  it.each([
    ['start', { firstFrame: image, keyframes: [{ image: other, at: 'start' }] }],
    ['end', { firstFrame: image, lastFrame: other, keyframes: [{ image: other, at: 'end' }] }],
    [
      'end',
      {
        firstFrame: image,
        keyframes: [
          { image, at: 'end' },
          { image: other, at: 'end' },
        ],
      },
    ],
  ])('refuses two Kling 4.0 pictures for the %s', (at, input) => {
    expect(adapter.preflight!(kling(input))).toMatch(new RegExp(`one picture for the ${at}`));
  });

  it('leaves out seed -1, which means a random seed', async () => {
    for (const [modelId, operation] of [
      ['alibaba/wan-3.0', 'text-to-video'],
      ['alibaba/wan-3.0-prime', 'text-to-video'],
      ['alibaba/qwen-image-3.0-pro', 'text-to-image'],
    ] as const) {
      expect(await bodyFor(modelId, operation, { prompt, seed: -1 })).not.toHaveProperty('seed');
      expect(await bodyFor(modelId, operation, { prompt, seed: 0 })).toMatchObject({ seed: 0 });
    }
  });

  it('lets a Seedance 2.5 edit or extension follow its clip', async () => {
    const edit = { prompt: 'Replace the car in [Video1]', references: references('video') };
    expect(
      await bodyFor('bytedance/seedance-2.5', 'reference-to-video', {
        ...edit,
        aspectRatio: 'auto',
        duration: 'auto',
      }),
    ).toMatchObject({ aspect_ratio: 'adaptive', duration: -1 });
    expect(
      await bodyFor('bytedance/seedance-2.5', 'reference-to-video', {
        ...edit,
        aspectRatio: '9:16',
      }),
    ).toMatchObject({ aspect_ratio: '9:16', duration: 5 });

    const unnamed = (type: 'image' | 'video') => {
      const value = context('bytedance/seedance-2.5', 'reference-to-video', {
        prompt,
        references: references(type),
      });
      delete value.input.input.aspectRatio;
      return bodyOf(value);
    };
    expect(await unnamed('video')).toMatchObject({ aspect_ratio: 'adaptive' });
    expect(await unnamed('image')).toMatchObject({ aspect_ratio: '16:9' });
  });

  it('sends no shape or resolution that an edit would ignore', async () => {
    const edit = { prompt, sourceVideo: video };
    expect(await bodyFor('google/gemini-omni-1.1-flash', 'video-edit', edit)).toEqual({
      prompt,
      resolution: '720p',
      video: video.url,
    });
    expect(await bodyFor('xai/grok-imagine-video', 'video-edit', edit)).toEqual({
      prompt,
      video: video.url,
    });
  });

  it('keeps the shape of the picture that it edits', async () => {
    const edit = { prompt, references: references('image') };
    for (const [modelId, follow] of [
      ['bytedance/seedream-5.0-pro', 'match_input_image'],
      ['openai/gpt-image-2', 'auto'],
      ['openai/gpt-image-2.5-flare', 'auto'],
      ['openai/gpt-image-2.5-sunburst', 'auto'],
    ] as const) {
      expect(await bodyFor(modelId, 'image-edit', edit)).toMatchObject({ aspect_ratio: follow });
      const square = modelId.startsWith('openai/') ? '1024x1024' : '1:1';
      for (const [operation, input] of [
        ['image-edit', { ...edit, aspectRatio: '1:1' }],
        ['text-to-image', { prompt }],
      ] as const)
        expect(await bodyFor(modelId, operation, input)).toMatchObject({ aspect_ratio: square });
    }
  });

  it.each([
    [[1000, 1000], '2048x2048'],
    [[1200, 1000], '2048x2048'],
    [[1500, 1000], '2048x1152'],
    [[900, 1600], '1152x2048'],
  ])('sends the 2K size nearest to a picture of %j for a GPT Image edit', async (sides, wanted) => {
    const [width, height] = sides as [number, number];
    const file = { type: 'image', mediaType: 'image/png', byteLength: 1_000 } as const;
    const edit = (input: object, measuredInputs: MeasuredInput[]) =>
      bodyOf(
        context('openai/gpt-image-2', 'image-edit', {
          prompt,
          references: references('image'),
          resolution: '2K',
          ...input,
        }),
        measuredInputs,
      );
    const measured = [{ ...file, path: 'references[0].asset', width, height }];
    const square = { aspect_ratio: '2048x2048' };
    expect(await edit({}, measured)).toMatchObject({ aspect_ratio: wanted });
    expect(await edit({ aspectRatio: '1:1' }, measured)).toMatchObject(square);
    // A picture that could not be measured.
    expect(await edit({}, [])).toMatchObject(square);
  });
});
