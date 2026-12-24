import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, GenerationArguments, Route } from '@media-router/contracts';
import { parseGenerationRequest, validateRouteInput } from '@media-router/contracts/generation';
import { TTS_VOICE_PRESETS } from '../apps/web/app/playground-fields';
import type { AdapterContext, ProviderAdapter } from '../packages/engine/src/adapters.js';
import { createElevenLabsAdapter } from '../packages/engine/src/elevenlabs.js';
import { createGoogleImageAdapter } from '../packages/engine/src/google.js';
import { inputMediaIssue, type MeasuredInput } from '../packages/engine/src/input-media-rules.js';
import { createMiniMaxImageAdapter } from '../packages/engine/src/minimax-image.js';
import { createMiniMaxTtsAdapter } from '../packages/engine/src/minimax-tts.js';
import { megabyte } from '../packages/engine/src/units.js';
import { createXaiAdapter } from '../packages/engine/src/xai.js';

type Operation = GenerateInput['operation'];
type Input = Partial<GenerationArguments>;
const url = (name: string) => ({ url: `https://assets.example.com/${name}` });
const prompt = 'A paper boat floats across still water.';
const firstFrame = url('first.png');
const sourceVideo = url('source.mp4');
const refs = (image: number, video = 0, audio = 0): GenerationArguments['references'] =>
  Object.entries({ image, video, audio }).flatMap(([type, count]) =>
    Array.from({ length: count }, (_, index) => ({
      type: type as 'image' | 'video' | 'audio',
      asset: url(`${type}-${index}`),
    })),
  );
const direct = ['minimax', 'xai', 'google', 'elevenlabs', 'kling', 'openai'];
const route = (modelId: string): Route =>
  catalog.routes.find(
    (entry) => entry.modelId === modelId && direct.includes(entry.adapter as string),
  )!;
/** With the defaults filled in, as the gateway does, so that no default may trip a rule. */
const request = (modelId: string, operation: Operation, input: Input): GenerateInput =>
  parseGenerationRequest({ modelId, operation, billing: 'managed', input });
const issues = (modelId: string, operation: Operation, input: Input) =>
  validateRouteInput(request(modelId, operation, input), route(modelId));

const h3 = ['minimax/h3', 'minimax/h3-highspeed', 'minimax/h3-lite', 'minimax/h3-max'];
const h3Image = ['minimax/h3-image', 'minimax/h3-image-highspeed'];
const omni12 = 'google/gemini-omni-1.2-flash';
const omni = [omni12, 'google/gemini-omni-1.1-flash'];
const kling4 = ['kling/kling-4.0', 'kling/kling-4.0-flash'];
const gptImage = catalog.routes
  .filter((entry) => entry.adapter === 'openai' && entry.operations.includes('image-edit'))
  .map((entry) => entry.modelId);

describe('Requests that a direct supplier would refuse or change', () => {
  type Case = [string, Operation, Input, Input, string, RegExp];
  it.each<Case>([
    ...h3.flatMap((modelId): Case[] => [
      [
        modelId,
        'image-to-video',
        { firstFrame, prompt: ' ' },
        { firstFrame, prompt },
        'input.prompt',
        /MiniMax needs a prompt/,
      ],
      [
        modelId,
        'reference-to-video',
        { references: refs(1) },
        { references: refs(1), prompt },
        'input.prompt',
        /MiniMax needs a prompt/,
      ],
    ]),
    // H3 Max has this limit in the model itself, so a request with more never gets here.
    ...h3
      .slice(0, 3)
      .map((modelId): Case => [
        modelId,
        'reference-to-video',
        { prompt, references: refs(9, 3, 1) },
        { prompt, references: refs(9, 3) },
        'input.references',
        /at most 12 references in total/,
      ]),
    [
      'xai/grok-imagine-video-1.5',
      'reference-to-video',
      { references: refs(1) },
      { references: refs(1), prompt },
      'input.prompt',
      /xAI needs a prompt/,
    ],
    [
      'xai/grok-imagine-image-2.0',
      'image-edit',
      { prompt, references: refs(1), aspectRatio: '16:9' },
      { prompt, references: refs(1), aspectRatio: 'source' },
      'input.aspectRatio',
      /keeps the shape of the image/,
    ],
    ...omni.flatMap((modelId): Case[] => [
      [
        modelId,
        'reference-to-video',
        { prompt, references: refs(7) },
        { prompt, references: refs(6) },
        'input.references',
        /at most 6 image references/,
      ],
      [
        modelId,
        'video-extend',
        { prompt, sourceVideo, references: refs(7) },
        { prompt, sourceVideo, references: refs(6) },
        'input.references',
        /at most 6 image references/,
      ],
    ]),
    ...(['reference-to-video', 'image-to-video'] as const).flatMap((operation): Case[] => {
      const input = { prompt, ...(operation === 'image-to-video' ? { firstFrame } : {}) };
      return [
        [
          omni12,
          operation,
          { ...input, duration: 11, references: refs(1, 2) },
          { ...input, duration: 15, references: refs(1, 1) },
          'input.references',
          /one reference video when the result is longer than 10 seconds/,
        ],
        [
          omni12,
          operation,
          { ...input, duration: 11, references: refs(0, 3) },
          { ...input, duration: 10, references: refs(0, 3) },
          'input.references',
          /one reference video when the result is longer than 10 seconds/,
        ],
      ];
    }),
    ...(['1:4', '4:1', '1:8', '8:1'] as const).map((aspectRatio): Case => [
      'google/nano-banana-pro',
      'text-to-image',
      { prompt, aspectRatio },
      { prompt, aspectRatio: '21:9' },
      'input.aspectRatio',
      /Nano Banana Pro/,
    ]),
    ...kling4.flatMap((modelId): Case[] => [
      [
        modelId,
        'text-to-video',
        { prompt: '雨'.repeat(11_001) },
        { prompt: '雨'.repeat(11_000) },
        'input.prompt',
        /11,000 in other languages/,
      ],
      [
        modelId,
        'image-to-video',
        { firstFrame, prompt: 'a'.repeat(13_000) + '雨'.repeat(5_501) },
        { firstFrame, prompt: 'a'.repeat(13_000) + '雨'.repeat(5_500) },
        'input.prompt',
        /11,000 in other languages/,
      ],
    ]),
  ])('%s %s %#', (modelId, operation, refused, accepted, field, message) => {
    const [issue, ...others] = issues(modelId, operation, refused);
    expect(issue).toMatchObject({ field, message: expect.stringMatching(message) });
    expect(others).toEqual([]);
    expect(issues(modelId, operation, accepted)).toEqual([]);
  });

  it.each([
    ['xai/grok-imagine-image-2.0', 'image-edit', { prompt, references: refs(1) }],
    ['xai/grok-imagine-video-1.5', 'image-to-video', { firstFrame }],
    ['google/nano-banana-2', 'text-to-image', { prompt, aspectRatio: '1:8' }],
    ['google/nano-banana-pro', 'text-to-image', { prompt }],
    ['kling/kling-4.0', 'text-to-video', { prompt: 'a'.repeat(26_000) }],
    // Each emoji is one character, although its length in JavaScript is two.
    ['kling/kling-4.0', 'text-to-video', { prompt: '雨'.repeat(10_998) + '🌧'.repeat(3) }],
  ] as const)('still takes %s %s %#', (modelId, operation, input) => {
    expect(issues(modelId, operation, input as Input)).toEqual([]);
  });
});

describe('Files that a direct supplier would refuse', () => {
  type File = Partial<MeasuredInput>;
  type Case = [string, Operation, string, File, File, RegExp];
  const measure = (path: string, file: File): MeasuredInput => {
    const type = file.type ?? 'image';
    const mediaType = { image: 'image/png', video: 'video/mp4', audio: 'audio/mpeg' }[
      type as 'image' | 'video' | 'audio'
    ];
    return { path, type, mediaType, byteLength: 1000, ...file };
  };
  const check = (modelId: string, operation: Operation, files: MeasuredInput[], input?: Input) =>
    inputMediaIssue(route(modelId), operation, files, input)?.message ?? null;
  const reference = 'references[0].asset';
  const video = (value: File): File => ({ type: 'video', ...value });
  const audio = (value: File): File => ({ type: 'audio', ...value });
  const size = (width: number, height: number): File => ({ width, height });

  it.each<Case>([
    ...(
      [
        ['kling/kling-4.0', 'image-to-video', 'firstFrame'],
        ['kling/kling-4.0', 'video-edit', reference],
        ['kling/kling-4.0-flash', 'reference-to-video', reference],
        ['kling/kling-4.5-preview', 'image-to-video', 'lastFrame'],
        ['kling/kling-image-4.0', 'image-edit', reference],
      ] as const
    ).flatMap(([modelId, operation, path]): Case[] => [
      [modelId, operation, path, size(640, 299), size(640, 300), /at least 300 pixels/],
      [modelId, operation, path, size(1002, 400), size(1000, 400), /2.5 times as wide/],
      [
        modelId,
        operation,
        path,
        { byteLength: 30 * megabyte + 1 },
        { byteLength: 30 * megabyte },
        /up to 30 MB/,
      ],
    ]),
    ...(
      [
        ['kling/kling-4.0', 30],
        ['kling/kling-4.0-flash', 20],
      ] as const
    ).flatMap(([modelId, seconds]) =>
      (
        [
          ['reference-to-video', reference],
          ['video-edit', 'sourceVideo'],
        ] as const
      ).flatMap(([operation, path]): Case[] => [
        [
          modelId,
          operation,
          path,
          video({ durationSeconds: seconds + 1 }),
          video({ durationSeconds: seconds }),
          new RegExp(`at most ${seconds} seconds`),
        ],
        [
          modelId,
          operation,
          path,
          video({ durationSeconds: 2.5 }),
          video({ durationSeconds: 3 }),
          /at least 3 seconds/,
        ],
        [
          modelId,
          operation,
          path,
          video(size(854, 480)),
          video(size(1280, 720)),
          /at least 700 pixels/,
        ],
        [
          modelId,
          operation,
          path,
          video(size(4096, 2160)),
          video(size(3840, 2160)),
          /8,294,400 pixels/,
        ],
        [
          modelId,
          operation,
          path,
          video({ mediaType: 'video/webm' }),
          video({ mediaType: 'video/quicktime' }),
          /MP4 or MOV/,
        ],
      ]),
    ),
    ...h3.flatMap((modelId): Case[] => {
      const r2v = 'reference-to-video';
      return [
        [modelId, 'image-to-video', 'firstFrame', size(400, 255), size(400, 256), /256 pixels/],
        [modelId, 'image-to-video', 'firstFrame', size(1002, 400), size(1000, 400), /2.5 times/],
        [modelId, r2v, reference, size(5761, 4000), size(5760, 4000), /5,760 pixels/],
        [modelId, r2v, reference, video({ mediaType: 'video/webm' }), video({}), /MP4 or MOV/],
        [
          modelId,
          r2v,
          reference,
          video({ durationSeconds: 16 }),
          video({ durationSeconds: 15 }),
          /at most 15 seconds/,
        ],
        [
          modelId,
          r2v,
          reference,
          video({ byteLength: 50 * megabyte + 1 }),
          video({ byteLength: 50 * megabyte }),
          /up to 50 MB/,
        ],
        [
          modelId,
          r2v,
          reference,
          audio({ mediaType: 'audio/ogg' }),
          audio({ mediaType: 'audio/wav' }),
          /MP3 or WAV/,
        ],
        [
          modelId,
          r2v,
          reference,
          audio({ durationSeconds: 1.5 }),
          audio({ durationSeconds: 2 }),
          /at least 2 seconds/,
        ],
      ];
    }),
    ...h3Image.flatMap((modelId): Case[] => [
      [modelId, 'image-edit', reference, size(300, 127), size(300, 128), /128 pixels/],
      [modelId, 'image-edit', reference, size(8193, 4096), size(8192, 4096), /8,192 pixels/],
      [modelId, 'image-edit', reference, size(1601, 400), size(1600, 400), /4 times as wide/],
      [modelId, 'image-edit', reference, size(400, 1601), size(400, 1600), /0.25 to 4 times/],
    ]),
    [
      'xai/grok-imagine-video',
      'video-edit',
      'sourceVideo',
      video({ durationSeconds: 9 }),
      video({ durationSeconds: 8.7 }),
      /at most 8.7 seconds/,
    ],
    [
      'xai/grok-imagine-video',
      'video-extend',
      'sourceVideo',
      video({ durationSeconds: 15.5 }),
      video({ durationSeconds: 15 }),
      /at most 15 seconds/,
    ],
    [
      'xai/grok-imagine-video',
      'video-extend',
      'sourceVideo',
      video({ durationSeconds: 1.5 }),
      video({ durationSeconds: 2 }),
      /at least 2 seconds/,
    ],
    ...(['video-edit', 'video-extend'] as const).map((operation): Case => [
      'xai/grok-imagine-video',
      operation,
      'sourceVideo',
      video({ mediaType: 'video/quicktime' }),
      video({}),
      /as MP4/,
    ]),
    [
      omni12,
      'reference-to-video',
      reference,
      video({ durationSeconds: 3.5 }),
      video({ durationSeconds: 3 }),
      /at most 3 seconds/,
    ],
    ...omni.flatMap((modelId): Case[] => [
      [
        modelId,
        'video-edit',
        'sourceVideo',
        video({ durationSeconds: 16 }),
        video({ durationSeconds: 15 }),
        /at most 15 seconds/,
      ],
      [
        modelId,
        'video-extend',
        'sourceVideo',
        video({ durationSeconds: 28 }),
        video({ durationSeconds: 27 }),
        /at most 27 seconds/,
      ],
    ]),
    ...gptImage.map((modelId): Case => [
      modelId,
      'image-edit',
      'mask',
      { mediaType: 'image/jpeg' },
      { mediaType: 'image/webp' },
      /PNG or WebP.*input.mask is JPEG/,
    ]),
  ])('%s %s %s %#', (modelId, operation, path, refused, accepted, message) => {
    expect(check(modelId, operation, [measure(path, refused)])).toMatch(message);
    expect(check(modelId, operation, [measure(path, accepted)])).toBeNull();
  });

  it.each([
    ['kling/kling-4.0', 'image-to-video', 'firstFrame'],
    ['kling/kling-4.0-flash', 'reference-to-video', reference],
    ['kling/kling-4.5-preview', 'image-to-video', 'firstFrame'],
    ['kling/kling-image-4.0', 'image-edit', reference],
  ] as const)('%s %s takes a WebP, which the page does not name', (modelId, operation, path) => {
    expect(check(modelId, operation, [measure(path, { mediaType: 'image/webp' })])).toBeNull();
  });

  it.each([
    ['kling/kling-4.0', 'video', 15, 30],
    ['kling/kling-4.0-flash', 'video', 10, 20],
    ['minimax/h3', 'video', 7.5, 15],
    ['minimax/h3', 'audio', 7.5, 15],
  ] as const)('%s adds up the seconds of all %s clips', (modelId, type, seconds, total) => {
    const clips = (extra: number) =>
      [0, extra].map((more, index) =>
        measure(`references[${index}].asset`, { type, durationSeconds: seconds + more }),
      );
    expect(check(modelId, 'reference-to-video', clips(1))).toMatch(
      new RegExp(`at most ${total} seconds of ${type} in total`),
    );
    expect(check(modelId, 'reference-to-video', clips(0))).toBeNull();
  });

  it.each(omni)('%s makes 30 seconds at most, with the source video', (modelId) => {
    const extend = (durationSeconds: number, input: Input = {}) => {
      const { input: args } = request(modelId, 'video-extend', { prompt, sourceVideo, ...input });
      const files = [measure('sourceVideo', video({ durationSeconds }))];
      return check(modelId, 'video-extend', files, args);
    };
    expect(extend(24.05, { duration: 7 })).toMatch(
      /^Google makes videos of at most 30 seconds.*duration to 6 or less/,
    );
    expect(extend(24.05, { duration: 6 })).toBeNull();
    // Without a duration we ask for 5 seconds.
    expect(extend(26)).toMatch(/duration to 4 or less/);
    expect(extend(25)).toBeNull();
  });

  it('makes 8K with Nano Banana 3 on Google only from a picture that is 2K already', () => {
    const upscale = (resolution: string, file: File) =>
      check('google/nano-banana-3', 'image-upscale', [measure(reference, file)], { resolution });
    // Exactly 2,048 patches of 32x32 pixels, which is one too few.
    expect(upscale('8K', size(2048, 1024))).toMatch(/^Google .*to 8K.*Upscale it to 2K first/);
    for (const file of [size(2049, 1024), size(4096, 400), {}])
      expect(upscale('8K', file)).toBeNull();
    expect(upscale('4K', size(1024, 1024))).toBeNull();
  });

  it.each(h3Image)('%s keeps a source shape between 1:3 and 3:1', (modelId) => {
    const edit = (sides: File, input: Input = { aspectRatio: 'source' }) =>
      check(modelId, 'image-edit', [measure(reference, sides)], input);
    expect(edit(size(3001, 1000))).toMatch(/^MiniMax can keep the shape of .*between 1:3 and 3:1/);
    expect(edit(size(1000, 3001))).toMatch(/between 1:3 and 3:1/);
    for (const sides of [size(3000, 1000), size(1000, 3000), {}]) expect(edit(sides)).toBeNull();
    expect(edit(size(3001, 1000), { aspectRatio: 'auto' })).toBeNull();
    const exact = { width: 1024, height: 1024 };
    expect(edit(size(3001, 1000), { aspectRatio: 'source', size: exact })).toBeNull();
  });

  it('allows for the silence that an MP3 encoder adds', () => {
    const sound = (durationSeconds: number) =>
      check('minimax/h3', 'reference-to-video', [measure(reference, audio({ durationSeconds }))]);
    expect(sound(15.2)).toBeNull();
    expect(sound(15.5)).toMatch(/at most 15 seconds/);
  });

  it.each(gptImage)('%s needs a mask with transparency, as large as the first image', (modelId) => {
    const edit = (mask: File, image: File = size(1536, 1024)) =>
      check(modelId, 'image-edit', [
        measure(reference, image),
        measure('references[1].asset', size(640, 640)),
        measure('mask', { ...size(1536, 1024), hasAlpha: true, ...mask }),
      ]);
    expect(edit({ hasAlpha: false })).toMatch(/OpenAI needs a mask with transparency/);
    expect(edit(size(1024, 1024))).toMatch(
      /same size as the first image\. input\.mask is 1024x1024 and that image is 1536x1024/,
    );
    expect(edit({})).toBeNull();
    // Unknown facts pass, and so does a photo that is stored on its side.
    expect(edit({ hasAlpha: undefined, width: undefined, height: undefined })).toBeNull();
    expect(edit({}, size(1024, 1536))).toBeNull();
  });

  it('takes a JPEG to edit with OpenAI, because the rule is about the mask only', () => {
    const jpeg = measure(reference, { mediaType: 'image/jpeg' });
    expect(gptImage).toHaveLength(5);
    expect(check(gptImage[0]!, 'image-edit', [jpeg])).toBeNull();
  });
});

describe('What the direct adapters send', () => {
  const context = (modelId: string, operation: Operation, input: Input): AdapterContext => {
    const target = route(modelId);
    return {
      jobId: '00000000-0000-4000-8000-000000000001',
      route: target,
      deployment: catalog.deployments.find(({ id }) => id === target.deploymentId)!,
      input: request(modelId, operation, input),
    };
  };
  const recorder = () => {
    const sent: { url: string; body: Record<string, any> }[] = [];
    const record: typeof fetch = async (target, init) => {
      sent.push({ url: String(target), body: JSON.parse(String(init?.body)) });
      return Response.json({ error: { message: 'The test ends here.' } }, { status: 400 });
    };
    return { sent, fetch: record };
  };
  const storeOutput = async () => ({ url: 'https://assets.example.com/out' }) as never;
  /** The one request that the adapter sends. The fake supplier then refuses it. */
  const send = async (
    create: (options: { fetch: typeof fetch }) => ProviderAdapter,
    ctx: AdapterContext,
  ) => {
    const { sent, fetch } = recorder();
    const result = await create({ fetch })
      .submit(ctx)
      .catch((error: Error) => error);
    if (!sent.length) throw result;
    expect(sent).toHaveLength(1);
    return sent[0]!;
  };

  it.each([
    ['0.5K', '512'],
    ['2K', '2K'],
  ])('asks Google for %s as image_size %s', async (resolution, imageSize) => {
    const { body } = await send(
      (options) =>
        createGoogleImageAdapter({ ...options, env: { GEMINI_API_KEY: 'x' }, storeOutput }),
      context('google/nano-banana-2', 'text-to-image', { prompt, resolution }),
    );
    expect(body.response_format.image_size).toBe(imageSize);
  });

  it.each([undefined, 'source'])('sends xAI no ratio for an edit with %s', async (aspectRatio) => {
    const { body } = await send(
      (options) => createXaiAdapter({ ...options, env: { XAI_API_KEY: 'x' } }),
      context('xai/grok-imagine-image-2.0', 'image-edit', {
        prompt,
        references: refs(1),
        ...(aspectRatio ? { aspectRatio } : {}),
      }),
    );
    expect(body).not.toHaveProperty('aspect_ratio');
  });

  describe('MiniMax image edits that keep the shape of the source', () => {
    const png = (width: number, height: number) => {
      const bytes = Buffer.alloc(33);
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
      bytes.writeUInt32BE(13, 8);
      bytes.write('IHDR', 12, 'ascii');
      bytes.writeUInt32BE(width, 16);
      bytes.writeUInt32BE(height, 20);
      return bytes;
    };
    /** A JPEG of 4000x3000, with the orientation that a phone writes. */
    const jpeg = (orientation: number) =>
      Buffer.concat([
        Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 34]),
        Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\x01', 'latin1'),
        Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]),
        Buffer.from([0xff, 0xc0, 0, 11, 8, 3000 >> 8, 3000 & 255, 4000 >> 8, 4000 & 255]),
        Buffer.from([1, 1, 0x11, 0, 0xff, 0xda, 0, 2, 0xff, 0xd9]),
      ]);
    const edit = (aspectRatio: string | undefined, bytes: Buffer, mediaType = 'image/png') => {
      const read: string[] = [];
      const result = send(
        (options) =>
          createMiniMaxImageAdapter({
            ...options,
            env: { MINIMAX_API_KEY: 'x' },
            readAsset: async (target) => {
              read.push(target);
              return { bytes, mediaType };
            },
          }),
        context('minimax/h3-image', 'image-edit', {
          prompt,
          references: refs(2),
          ...(aspectRatio ? { aspectRatio } : {}),
        }),
      );
      return { read, result };
    };

    it.each([
      [1920, 1080, '16:9'],
      [1080, 1920, '9:16'],
      [3000, 1000, '3:1'],
      [1000, 3000, '1:3'],
      [1023, 769, '294:221'],
    ])('sends %sx%s as %s', async (width, height, ratio) => {
      const { read, result } = edit('source', png(width, height));
      const { body } = await result;
      expect(body.aspect_ratio).toBe(ratio);
      expect(read).toEqual([refs(1)![0]!.asset.url]);
      const [x, y] = ratio.split(':').map(Number) as [number, number];
      expect(Math.abs((x / y) * (height / width) - 1)).toBeLessThan(0.001);
    });

    it.each([
      [1, '4:3'],
      [3, '4:3'],
      [6, '3:4'],
      [8, '3:4'],
    ])('sees a photo with orientation %s as people do', async (orientation, ratio) => {
      const { body } = await edit('source', jpeg(orientation), 'image/jpeg').result;
      expect(body.aspect_ratio).toBe(ratio);
    });

    it('reads nothing when the caller did not ask for the source shape', async () => {
      const { read, result } = edit(undefined, png(1920, 1080));
      expect((await result).body.aspect_ratio).toBe('auto');
      expect(read).toEqual([]);
    });

    it.each([
      ['wider than 3:1', png(3001, 1000)],
      ['unreadable', Buffer.from('not a picture')],
    ])('sends nothing when the source is %s', async (_name, bytes) => {
      await expect(edit('source', bytes).result).rejects.toMatchObject({
        field: 'input.aspectRatio',
        verifiedZeroBill: true,
        message: expect.stringMatching(/between 1:3 and 3:1/),
      });
    });
  });

  it.each(['minimax/speech-02-hd', 'minimax/speech-2.8-hd', 'minimax/speech-2.8-turbo'])(
    'refuses 10,000 characters for %s, which must have fewer',
    (modelId) => {
      const adapter = createMiniMaxTtsAdapter({ env: { MINIMAX_API_KEY: 'x' } });
      const check = (length: number) =>
        adapter.preflight!(context(modelId, 'text-to-speech', { prompt: 'a'.repeat(length) }));
      expect(check(10_000)).toMatch(/up to 9,999 characters/);
      expect(check(9_999)).toBeNull();
    },
  );

  describe('ElevenLabs voices', () => {
    const create = (options: { fetch: typeof fetch }) =>
      createElevenLabsAdapter({ ...options, env: { ELEVENLABS_API_KEY: 'x' }, storeOutput });
    const LAST_DAY = '2026-12-30T23:59:59Z';
    const AFTER = '2026-12-31T00:00:00Z';
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(AFTER) }));
    afterEach(() => vi.useRealTimers());
    const voiceSent = async (voice?: string, modelId = 'elevenlabs/eleven-v4') => {
      const { url: target } = await send(
        create,
        context(modelId, 'text-to-speech', { prompt, ...(voice ? { voice } : {}) }),
      );
      return /text-to-speech\/([^?]+)/.exec(target)![1];
    };

    // https://elevenlabs.io/docs/help-center/product/voices/my-voices/what-are-default-voices
    it.each([
      ['Roger', 'CwhRBWXzGAHq8TQ4Fs17', 'Darian', 'gOupLcAkjEnguROwi4oS'],
      ['Sarah', 'EXAVITQu4vr4xnSDxMaL', 'Talia', 'OZ0L6eISlOejga3XjDFt'],
      ['Laura', 'FGY2WhTYpPnrIDTdsKH5', 'Elara', 'WQP7cQUF5aAS6Axh5yaa'],
      ['Charlie', 'IKne3meq5aSn9XLyUdCD', 'Baxter', 'jSuBIjxMKhqIfb0wCK1F'],
      ['George', 'JBFqnCBsd6RMkjVDRZzb', 'Eldrin', '6WwXjDDEMyNmFG95zycZ'],
      ['River', 'SAz9YHcvj6GT2YYXdXww', 'Elowen', 'dvbL7qkNGZY1IqPGZAjM'],
      ['Harry', 'SOYHLrjzK2X1ezoPC6cr', 'Kaelen', '10NkTYmU7tSz3Kkl3Lex'],
      ['Liam', 'TX3LPaxmHKxFdv7VOQHJ', 'Lawrence', 'ktkP7Nsj67dw2zcplQYt'],
      ['Alice', 'Xb7hH8MSUJpSbSDYk0k2', 'Alicia', 'BFd5oBc2DDna33pSi4Gf'],
      ['Matilda', 'XrExE9yKIg1WjnnlVkGX', 'Maisie', 'QtY3JBOUKEB5xzrRfOKc'],
      ['Will', 'bIHbv24MWmeRgasZH58o', 'Warren', '7QN34D2r3hCNwbOYIeK0'],
      ['Jessica', 'cgSgspJ2msm6clMCkdW9', 'Jade', 'g7LVvkPWALzPxOQbF6OE'],
      ['Eric', 'cjVigY5qzO86Huf0OWal', 'Eddie', 'l7kNoIfnJKPg7779LI2t'],
      ['Chris', 'iP95p4xoKVk53GoZ742B', 'Caleb', 'AaOhDHYJ1XLZk74lXhdE'],
      ['Brian', 'nPczCjzI2devNBz1zQrb', 'Sawyer', '8dEUmyPMdDdK91vboYih'],
      ['Daniel', 'onwK4e9ZLuTAKqWW03F9', 'Finley', 'fnYMz3F5gMEDGMWcH1ex'],
      ['Lily', 'pFZP5JQG7iQjIQuC4Bku', 'Florence', '22N9cF8z0o7y23njdyaY'],
      ['Bill', 'pqHfZKP75CvOlQylNhV4', 'Wyatt', 'FrS6cKLB1wg4WYgPa9GW'],
      // Not in that table: the Voice Library has these two under their old names.
      ['Adam', 'pNInz6obpgDQGcFmaJgB', 'Adam', 'eGSd0uV8dNQnZuEEX9lu'],
      ['Bella', 'hpp4J3VqNfWAUOO0d1Us', 'Bella', 'dsigZNN9uZvzbZVKvb6a'],
    ])('sends %s (%s) as its replacement %s', async (oldName, oldId, newName, newId) => {
      for (const voice of [oldName, oldName.toLowerCase(), oldId, newName, newId])
        expect(await voiceSent(voice), voice).toBe(newId);

      // A free ElevenLabs account cannot use the replacements, so the old voice comes first.
      vi.setSystemTime(new Date(LAST_DAY));
      for (const voice of [oldName, oldName.toLowerCase(), oldId])
        expect(await voiceSent(voice), voice).toBe(oldId);
      expect(await voiceSent(newId)).toBe(newId);
      if (newName !== oldName) expect(await voiceSent(newName)).toBe(newId);
    });

    // ElevenLabs retires Callum with the others and does not serve the replacement it published.
    it.each([LAST_DAY, AFTER])('refuses Callum on %s, before it sends anything', async (now) => {
      vi.setSystemTime(new Date(now));
      const { sent, fetch } = recorder();
      const adapter = create({ fetch });
      for (const voice of ['Callum', 'callum', 'N2lVS1w4EtoT3dr4eOWO', 'fs2OqxduwXgp9foh2xjK'])
        await expect(
          adapter.submit(context('elevenlabs/eleven-v4', 'text-to-speech', { prompt, voice })),
          voice,
        ).rejects.toMatchObject({
          verifiedZeroBill: true,
          message: expect.stringMatching(/Eldrin/),
        });
      expect(
        adapter.preflight!(
          context('elevenlabs/eleven-v4', 'text-to-dialogue', {
            prompt: 'Callum: What time is the train?\nTalia: It leaves at dawn.',
          }),
        ),
      ).toMatch(/standard ElevenLabs voice/);
      expect(sent).toEqual([]);
    });

    // ElevenLabs sends these three IDs on to the replacement itself, and publishes no other ID.
    it.each([
      ['Rachel', 'Janet', '21m00Tcm4TlvDq8ikWAM'],
      ['Aria', 'Zoe', '9BWtsMINqrJLrRacOk9x'],
      ['Charlotte', 'Helen', 'XB0fDUnXU5powFXDhCwa'],
    ])('offers the voice that %s became as %s', async (oldName, newName, id) => {
      for (const voice of [oldName, newName, id]) expect(await voiceSent(voice)).toBe(id);
    });

    it.each(
      catalog.routes
        .filter((entry) => entry.adapter === 'elevenlabs')
        .map((entry) => [entry.modelId]),
    )('uses George, then his replacement, when %s gets no voice', async (modelId) => {
      expect(await voiceSent(undefined, modelId)).toBe('6WwXjDDEMyNmFG95zycZ');
      vi.setSystemTime(new Date(LAST_DAY));
      expect(await voiceSent(undefined, modelId)).toBe('JBFqnCBsd6RMkjVDRZzb');
    });

    it('takes every voice that the Playground offers', async () => {
      const models = Object.keys(TTS_VOICE_PRESETS).filter((id) => id.startsWith('elevenlabs/'));
      expect(models.length).toBeGreaterThan(0);
      for (const modelId of models)
        for (const voice of TTS_VOICE_PRESETS[modelId]!)
          expect(await voiceSent(voice, modelId), `${modelId} ${voice}`).toMatch(/^\w{20}$/);
    });

    it('uses the replacements in a dialogue', async () => {
      const { body } = await send(
        create,
        context('elevenlabs/eleven-v4', 'text-to-dialogue', {
          prompt: 'George: What time is the train?\nTalia: It leaves at dawn.',
        }),
      );
      expect(body.inputs.map((turn: { voice_id: string }) => turn.voice_id)).toEqual([
        '6WwXjDDEMyNmFG95zycZ',
        'OZ0L6eISlOejga3XjDFt',
      ]);
    });

    // Accounts opened since March 2026 never had the old voices.
    describe('when the account does not have a voice', () => {
      const answer = async (
        status: number,
        code: string,
        operation: 'text-to-speech' | 'text-to-dialogue',
        input: Input,
      ) => {
        const { sent, fetch } = recorder();
        const refused = async (...request: Parameters<typeof fetch>) => {
          await fetch(...request);
          return Response.json({ detail: { type: 'x', code, message: 'No.' } }, { status });
        };
        const result = await create({ fetch: refused })
          .submit(context('elevenlabs/eleven-v4', operation, input))
          .catch((error: Error) => error);
        return { sent, result };
      };
      const idsOf = (sent: { url: string }[]) =>
        sent.map(({ url: target }) => /text-to-speech\/([^?]+)/.exec(target)?.[1]);

      it.each([
        [404, 'voice_not_found'],
        [403, 'voice_access_denied'],
      ])('asks once more with the replacement after %s %s', async (status, code) => {
        vi.setSystemTime(new Date(LAST_DAY));
        const { sent, result } = await answer(status, code, 'text-to-speech', { prompt });
        expect(idsOf(sent)).toEqual(['JBFqnCBsd6RMkjVDRZzb', '6WwXjDDEMyNmFG95zycZ']);
        expect(sent[1]!.body).toEqual(sent[0]!.body);
        expect(result).toMatchObject({
          name: 'SubmissionRejected',
          failureCategory: 'invalid',
          providerCode: 'unsupported_voice',
        });
      });

      it('does the same for every voice of a dialogue', async () => {
        vi.setSystemTime(new Date(LAST_DAY));
        const { sent } = await answer(404, 'voice_not_found', 'text-to-dialogue', {
          prompt: 'George: What time is the train?\nTalia: It leaves at dawn.',
        });
        expect(
          sent.map(({ body }) => body.inputs.map((turn: { voice_id: string }) => turn.voice_id)),
        ).toEqual([
          ['JBFqnCBsd6RMkjVDRZzb', 'OZ0L6eISlOejga3XjDFt'],
          ['6WwXjDDEMyNmFG95zycZ', 'OZ0L6eISlOejga3XjDFt'],
        ]);
      });

      it.each([
        [400, 'text_too_long'],
        [401, 'invalid_api_key'],
        [402, 'paid_plan_required'],
        [429, 'rate_limit_exceeded'],
        [500, 'voice_not_found'],
      ])('asks only once after %s %s', async (status, code) => {
        vi.setSystemTime(new Date(LAST_DAY));
        const { sent } = await answer(status, code, 'text-to-speech', { prompt });
        expect(idsOf(sent)).toEqual(['JBFqnCBsd6RMkjVDRZzb']);
      });

      it('asks only once when there is no other voice', async () => {
        vi.setSystemTime(new Date(LAST_DAY));
        for (const voice of ['Eldrin', 'Rachel']) {
          const { sent } = await answer(404, 'voice_not_found', 'text-to-speech', {
            prompt,
            voice,
          });
          expect(sent, voice).toHaveLength(1);
        }
        vi.setSystemTime(new Date(AFTER));
        const { sent } = await answer(404, 'voice_not_found', 'text-to-speech', { prompt });
        expect(idsOf(sent)).toEqual(['6WwXjDDEMyNmFG95zycZ']);
      });
    });

    it('names voices that exist when it refuses one', () => {
      const { fetch } = recorder();
      const refusal = create({ fetch }).preflight!(
        context('elevenlabs/eleven-v4', 'text-to-speech', { prompt, voice: 'Nobody' }),
      );
      expect(refusal).toMatch(/Eldrin.*Talia/);
    });
  });
});
