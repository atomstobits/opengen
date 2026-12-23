import { describe, expect, it, vi } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, GenerationArguments, Route } from '@media-router/contracts';
import { parseGenerationRequest, validateRouteInput } from '@media-router/contracts/generation';
import { inputMediaIssue, type MeasuredInput } from '../packages/engine/src/input-media-rules.js';
import { createRunwayAdapter } from '../packages/engine/src/runway.js';
import { megabyte } from '../packages/engine/src/units.js';

type Operation = GenerateInput['operation'];
type Input = Partial<GenerationArguments>;
const url = (name: string) => ({ url: `https://assets.example/${name}` });
const image = { type: 'image', asset: url('a.png') } as const;
const audio = { type: 'audio', asset: url('a.mp3') } as const;
const firstFrame = url('first.png');
const lastFrame = url('last.png');
const sourceVideo = url('source.mp4');
const prompt = 'A paper boat floats across still water.';
const route = (modelId: string): Route =>
  catalog.routes.find((entry) => entry.adapter === 'runway' && entry.modelId === modelId)!;
/** With the defaults filled in, as the gateway does, so that no default may trip a rule. */
const request = (modelId: string, operation: Operation, input: Input): GenerateInput =>
  parseGenerationRequest({ modelId, operation, billing: 'managed', input });
const issues = (modelId: string, operation: Operation, input: Input) =>
  validateRouteInput(request(modelId, operation, input), route(modelId));

describe('Requests that Runway would refuse or change', () => {
  it.each<[string, Operation, Input, Input, string, RegExp]>([
    ...['bytedance/seedance-2.0', 'bytedance/seedance-2.0-fast', 'bytedance/seedance-2.0-mini'].map(
      (modelId): [string, Operation, Input, Input, string, RegExp] => [
        modelId,
        'reference-to-video',
        { references: [image], prompt: '  ' },
        { references: [image], prompt },
        'input.prompt',
        /needs a prompt/,
      ],
    ),
    [
      'xai/grok-imagine-video-1.5',
      'reference-to-video',
      { prompt, references: [audio] },
      { prompt, references: [audio, image] },
      'input.references',
      /at least one image/,
    ],
    ...(['auto', 'source'] as const).map(
      (aspectRatio): [string, Operation, Input, Input, string, RegExp] => [
        'minimax/h3',
        'reference-to-video',
        { prompt, references: [audio], aspectRatio },
        { prompt, references: [audio, image], aspectRatio },
        'input.aspectRatio',
        /Set aspectRatio/,
      ],
    ),
    ...['kling/kling-4.0', 'kling/kling-4.0-flash'].map(
      (modelId): [string, Operation, Input, Input, string, RegExp] => [
        modelId,
        'image-to-video',
        { firstFrame, references: [image] },
        { firstFrame, references: [image], prompt },
        'input.prompt',
        /needs a prompt/,
      ],
    ),
    [
      'kling/kling-4.5-preview',
      'image-to-video',
      { firstFrame, lastFrame },
      { firstFrame, lastFrame, prompt },
      'input.prompt',
      /needs a prompt/,
    ],
    [
      'kling/kling-4.5-preview',
      'image-to-video',
      { lastFrame },
      { lastFrame, prompt },
      'input.prompt',
      /needs a prompt/,
    ],
    [
      'google/gemini-omni-1.2-flash',
      'video-extend',
      { prompt, sourceVideo, references: [image] },
      { prompt, sourceVideo },
      'input.references',
      /no image references/,
    ],
    [
      'google/gemini-omni-1.2-flash',
      'video-edit',
      { prompt, sourceVideo, aspectRatio: '9:16' },
      { prompt, sourceVideo },
      'input.aspectRatio',
      /Leave aspectRatio out/,
    ],
    [
      'google/nano-banana-2.1',
      'image-edit',
      { prompt, references: [image], aspectRatio: 'auto' },
      { prompt, references: [image], aspectRatio: '16:9' },
      'input.aspectRatio',
      /Set aspectRatio/,
    ],
    [
      'google/nano-banana-2.1',
      'text-to-image',
      { prompt, aspectRatio: 'auto' },
      { prompt },
      'input.aspectRatio',
      /Set aspectRatio/,
    ],
    // 13,000 / 26,000 + 5,500 / 11,000 is exactly 1.
    ...['kling/kling-4.0', 'kling/kling-4.0-flash'].map(
      (modelId): [string, Operation, Input, Input, string, RegExp] => [
        modelId,
        'text-to-video',
        { prompt: 'a'.repeat(13_000) + '船'.repeat(5_501) },
        { prompt: 'a'.repeat(13_000) + '船'.repeat(5_500) },
        'input.prompt',
        /26,000 characters in English or 11,000 in other languages/,
      ],
    ),
    ...['openai/gpt-image-2.5-flare', 'openai/gpt-image-2.5-sunburst'].map(
      (modelId): [string, Operation, Input, Input, string, RegExp] => [
        modelId,
        'text-to-image',
        { prompt, quality: 'auto' },
        { prompt, quality: 'high' },
        'input.quality',
        /low, medium, high, xhigh or max/,
      ],
    ),
    [
      'elevenlabs/multilingual-v2',
      'text-to-speech',
      { prompt: '😀'.repeat(501) },
      { prompt: '😀'.repeat(500) },
      'input.prompt',
      /counts most emoji as two/,
    ],
  ])('%s %s', (modelId, operation, refused, accepted, field, message) => {
    const found = issues(modelId, operation, refused);
    expect(found.map((issue) => issue.field)).toEqual([field]);
    expect(found[0]!.message).toMatch(message);
    expect(issues(modelId, operation, accepted)).toEqual([]);
  });

  it('keeps taking requests close to the refused ones', () => {
    // Only the 2.0 family needs a prompt beside references.
    expect(issues('bytedance/seedance-2.5', 'reference-to-video', { references: [image] })).toEqual(
      [],
    );
    // The default shape, 16:9, is fine for audio alone.
    expect(issues('minimax/h3', 'reference-to-video', { prompt, references: [audio] })).toEqual([]);
    for (const modelId of ['kling/kling-4.0', 'kling/kling-4.0-flash', 'kling/kling-4.5-preview'])
      expect(issues(modelId, 'image-to-video', { firstFrame })).toEqual([]);
    // Runway publishes the extend rule for Omni 1.2 only, and 1.1 has a ratio of its own.
    const omni11 = 'google/gemini-omni-1.1-flash';
    expect(issues(omni11, 'video-extend', { prompt, sourceVideo, references: [image] })).toEqual(
      [],
    );
    expect(issues(omni11, 'video-edit', { prompt, sourceVideo, aspectRatio: '9:16' })).toEqual([]);
    expect(issues('google/nano-banana-2.1', 'image-edit', { prompt, references: [image] })).toEqual(
      [],
    );
    expect(
      issues('openai/gpt-image-2.5-flare', 'image-edit', { prompt, references: [image] }),
    ).toEqual([]);
  });

  it('reports a long plain text once', () => {
    expect(
      issues('elevenlabs/multilingual-v2', 'text-to-speech', { prompt: 'a'.repeat(1_001) }),
    ).toHaveLength(1);
  });
});

describe('Files that Runway would refuse', () => {
  const file = (
    type: 'image' | 'video' | 'audio',
    path: string,
    value: Partial<MeasuredInput>,
  ): MeasuredInput => ({
    path,
    type,
    mediaType: { image: 'image/png', video: 'video/mp4', audio: 'audio/mpeg' }[type],
    byteLength: 1_000_000,
    ...value,
  });
  const source = (durationSeconds: number) => file('video', 'sourceVideo', { durationSeconds });
  const clip = (durationSeconds: number, index = 0) =>
    file('video', `references[${index}].asset`, { durationSeconds });
  const sized = (width: number, height: number) =>
    file('video', 'references[0].asset', { width, height });
  const sound = (value: number | Partial<MeasuredInput>) =>
    file(
      'audio',
      'references[0].asset',
      typeof value === 'number' ? { durationSeconds: value } : value,
    );
  const frame = (value: Partial<MeasuredInput>) => file('image', 'firstFrame', value);
  const picture = (width: number, height: number) =>
    file('image', 'references[0].asset', { width, height });

  it.each<[string, Operation, MeasuredInput[], MeasuredInput[], RegExp]>([
    [
      'kling/kling-4.0',
      'image-to-video',
      [frame({ byteLength: 16 * megabyte + 1 })],
      [frame({ byteLength: 16 * megabyte })],
      /up to 16 MB/,
    ],
    [
      'kling/kling-4.0',
      'video-edit',
      [file('video', 'sourceVideo', { byteLength: 32 * megabyte + 1 })],
      [file('video', 'sourceVideo', { byteLength: 32 * megabyte })],
      /up to 32 MB/,
    ],
    [
      'minimax/h3',
      'reference-to-video',
      [sound({ byteLength: 32 * megabyte + 1 })],
      [sound({ byteLength: 32 * megabyte })],
      /up to 32 MB/,
    ],
    ...['audio/ogg', 'audio/webm'].map(
      (mediaType): [string, Operation, MeasuredInput[], MeasuredInput[], RegExp] => [
        'bytedance/seedance-2.0',
        'reference-to-video',
        [sound({ mediaType })],
        [sound({ mediaType: 'audio/mp4' })],
        /as MP3, WAV, FLAC or M4A/,
      ],
    ),
    [
      'kling/kling-4.5-preview',
      'image-to-video',
      [frame({ mediaType: 'image/webp' })],
      [frame({ mediaType: 'image/jpeg' })],
      /as PNG or JPEG/,
    ],
    [
      'kling/kling-4.5-preview',
      'image-to-video',
      [frame({ width: 299, height: 400 })],
      [frame({ width: 300, height: 400 })],
      /at least 300 pixels/,
    ],
    [
      'kling/kling-4.5-preview',
      'image-to-video',
      [frame({ width: 1010, height: 400 })],
      [frame({ width: 1000, height: 400 })],
      /0\.4 to 2\.5 times/,
    ],
    ...['kling/kling-4.0', 'kling/kling-4.0-flash'].flatMap(
      (modelId): [string, Operation, MeasuredInput[], MeasuredInput[], RegExp][] => [
        [
          modelId,
          'image-to-video',
          [frame({ width: 299, height: 400 })],
          [frame({ width: 300, height: 400 })],
          /at least 300 pixels/,
        ],
        [modelId, 'video-edit', [picture(299, 400)], [picture(300, 400)], /at least 300 pixels/],
        [
          modelId,
          'image-to-video',
          [frame({ width: 1010, height: 400 })],
          [frame({ width: 1000, height: 400 })],
          /0\.4 to 2\.5 times/,
        ],
      ],
    ),
    [
      'kling/kling-4.0',
      'video-edit',
      [picture(1010, 400)],
      [picture(1000, 400)],
      /0\.4 to 2\.5 times/,
    ],
    [
      'xai/grok-imagine-video-1.5',
      'reference-to-video',
      [sound(2.5)],
      [sound(3)],
      /at least 3 seconds/,
    ],
    [
      'xai/grok-imagine-video-1.5',
      'reference-to-video',
      [sound(16)],
      [sound(15)],
      /at most 15 seconds/,
    ],
    ...['google/gemini-omni-1.1-flash', 'google/gemini-omni-1.2-flash'].flatMap(
      (modelId): [string, Operation, MeasuredInput[], MeasuredInput[], RegExp][] => [
        [modelId, 'reference-to-video', [clip(11)], [clip(10), clip(10, 1)], /at most 10 seconds/],
        [modelId, 'video-extend', [source(31)], [source(30)], /at most 30 seconds/],
      ],
    ),
    [
      'google/gemini-omni-1.1-flash',
      'video-edit',
      [source(10.2)],
      [source(10)],
      /at most 10 seconds/,
    ],
    [
      'google/gemini-omni-1.2-flash',
      'video-edit',
      [source(10)],
      [source(9.96)],
      /shorter than 10 seconds/,
    ],
    ['kling/kling-4.0-flash', 'video-edit', [source(2)], [source(3)], /at least 3 seconds/],
    // Runway trims a clip of 20 to 21 seconds, so one alone is fine.
    ['kling/kling-4.0-flash', 'video-edit', [source(22)], [source(21)], /at most 21 seconds/],
    [
      'kling/kling-4.0-flash',
      'video-edit',
      [source(10.5), clip(10)],
      [source(10), clip(10)],
      /in total/,
    ],
    // Kling 4.0 limits the reference videos and says nothing about the clip to edit.
    [
      'kling/kling-4.0',
      'video-edit',
      [source(90), clip(15), clip(15.5, 1)],
      [source(90), clip(15), clip(15, 1)],
      /at most 30 seconds of video in total/,
    ],
    ['kling/kling-4.0', 'video-edit', [clip(32)], [clip(31)], /at most 31 seconds/],
    [
      'kling/kling-4.0',
      'video-edit',
      [sized(690, 1000)],
      [sized(700, 1000), file('video', 'sourceVideo', { width: 640, height: 480 })],
      /at least 700 pixels/,
    ],
    ['kling/kling-4.0', 'video-edit', [sized(2560, 1000)], [sized(2500, 1000)], /0\.4 to 2\.5/],
    [
      'kling/kling-4.0-flash',
      'video-edit',
      [file('video', 'sourceVideo', { width: 854, height: 480 })],
      [file('video', 'sourceVideo', { width: 1280, height: 720 })],
      /at least 700 pixels/,
    ],
    ...['bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash', 'bytedance/seedance-2.6'].flatMap(
      (modelId): [string, Operation, MeasuredInput[], MeasuredInput[], RegExp][] => [
        [modelId, 'video-edit', [source(90)], [source(30)], /at most 30 seconds of video in total/],
        [modelId, 'video-extend', [source(20), clip(15)], [source(20), clip(10)], /in total/],
        [
          modelId,
          'video-edit',
          [sound(16), sound(15)],
          [sound(15), sound(15)],
          /of audio in total/,
        ],
        [modelId, 'reference-to-video', [clip(16), clip(15, 1)], [clip(15), clip(15, 1)], /total/],
        [
          modelId,
          'reference-to-video',
          [sound(31)],
          [sound(30), clip(30, 1)],
          /30 seconds of audio/,
        ],
      ],
    ),
    ...['bytedance/seedance-2.0', 'bytedance/seedance-2.0-fast', 'bytedance/seedance-2.0-mini']
      .concat('minimax/h3')
      .flatMap((modelId): [string, Operation, MeasuredInput[], MeasuredInput[], RegExp][] => [
        [
          modelId,
          'reference-to-video',
          [clip(8), clip(8, 1)],
          [clip(8), clip(7, 1)],
          /15 seconds of video/,
        ],
        [
          modelId,
          'reference-to-video',
          [sound(16)],
          [sound(15), clip(15, 1)],
          /15 seconds of audio/,
        ],
      ]),
    ...(
      [
        ['minimax/h3', ['firstFrame', 'lastFrame'], 0.2, 4],
        ['minimax/h3', ['references[0].asset'], 0.2, 4],
        ['minimax/h3-max', ['firstFrame', 'lastFrame'], 0.2, 4],
        ['google/gemini-omni-1.2-flash', ['firstFrame', 'lastFrame'], 0.5, 2],
        ['google/nano-banana-2.1', ['references[0].asset'], 0.25, 4],
        ['xai/grok-imagine-video-1.5', ['firstFrame'], 0.4, 2.5],
        ['xai/grok-imagine-video-1.5-lite', ['firstFrame'], 0.4, 2.5],
      ] as const
    ).flatMap(([modelId, paths, narrow, wide]) =>
      paths.flatMap((path): [string, Operation, MeasuredInput[], MeasuredInput[], RegExp][] => {
        const operation = modelId.startsWith('google/nano')
          ? 'image-edit'
          : path.startsWith('references')
            ? 'reference-to-video'
            : 'image-to-video';
        const shape = (width: number, height: number) => [file('image', path, { width, height })];
        return [
          [modelId, operation, shape(wide * 400 + 1, 400), shape(wide * 400, 400), /times as wide/],
          [
            modelId,
            operation,
            shape(narrow * 2000 - 1, 2000),
            shape(narrow * 2000, 2000),
            /times as wide/,
          ],
        ];
      }),
    ),
    [
      'minimax/h3-max',
      'image-to-video',
      [frame({ width: 255, height: 400 })],
      [frame({ width: 256, height: 400 })],
      /at least 256 pixels/,
    ],
    [
      'google/gemini-omni-1.2-flash',
      'video-edit',
      [
        file('video', 'sourceVideo', { byteLength: 32 * megabyte }),
        file('image', 'references[0].asset', { byteLength: 16 * megabyte }),
        file('image', 'references[1].asset', { byteLength: 16 * megabyte }),
        file('image', 'references[2].asset', { byteLength: 1 }),
      ],
      [
        file('video', 'sourceVideo', { byteLength: 32 * megabyte }),
        file('image', 'references[0].asset', { byteLength: 16 * megabyte }),
        file('image', 'references[1].asset', { byteLength: 16 * megabyte }),
      ],
      /64 MB of images and videos in total.*have 64\.1 MB/,
    ],
    ...['bytedance/seedance-2.6', 'bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash'].flatMap(
      (modelId): [string, Operation, MeasuredInput[], MeasuredInput[], RegExp][] => [
        [
          modelId,
          'reference-to-video',
          [sized(640, 360)],
          // Runway's own 480p sizes, from the widest to the squarest, and an old camera's.
          [sized(992, 432), sized(848, 480), sized(480, 854), sized(640, 640), sized(640, 480)],
          /at least 480p.*640x360/,
        ],
        [
          modelId,
          'video-extend',
          [file('video', 'sourceVideo', { width: 720, height: 404 })],
          [file('video', 'sourceVideo', { width: 720, height: 1280 })],
          /at least 480p/,
        ],
      ],
    ),
  ])('%s %s', (modelId, operation, refused, accepted, message) => {
    expect(inputMediaIssue(route(modelId), operation, refused)?.message).toMatch(message);
    expect(inputMediaIssue(route(modelId), operation, accepted)).toBeNull();
  });

  it.each([
    // Runway names this shape for 1.2 and for the first Omni Flash, but not for 1.1.
    ['google/gemini-omni-1.1-flash', 'image-to-video', frame({ width: 1200, height: 400 })],
    // It says "at least 480p" only from Seedance 2.5.
    ['bytedance/seedance-2.0', 'reference-to-video', sized(640, 360)],
  ] as const)(
    'takes any shape or size where Runway names none: %s',
    (modelId, operation, value) => {
      expect(inputMediaIssue(route(modelId), operation, [value])).toBeNull();
    },
  );

  it('takes a wide reference picture for Kling 4.0 Flash, whose limit names only the frame', () => {
    const flash = route('kling/kling-4.0-flash');
    expect(inputMediaIssue(flash, 'video-edit', [picture(1200, 400)])).toBeNull();
  });

  it('compares a set shape with the first frame, which Seedance follows', () => {
    const seedance = route('bytedance/seedance-2.5');
    const wide = [frame({ width: 1920, height: 1088 })];
    const found = (aspectRatio: string) =>
      inputMediaIssue(seedance, 'image-to-video', wide, { aspectRatio })?.message ?? null;
    expect(found('9:16')).toMatch(/1920x1088, not 9:16/);
    expect(found('16:9')).toBeNull();
    expect(found('source')).toBeNull();
  });

  it('limits the size of files for every Runway route that takes them', () => {
    for (const entry of catalog.routes.filter(({ adapter }) => adapter === 'runway')) {
      const large = file('image', 'references[0].asset', { byteLength: 17 * megabyte });
      const operation = entry.operations.at(-1)!;
      if (operation !== 'text-to-speech')
        expect(inputMediaIssue(entry, operation, [large]), entry.id).not.toBeNull();
    }
  });
});

describe('What the Runway adapter sends', () => {
  const sent = async (
    modelId: string,
    operation: Operation,
    input: Input,
    measuredInputs?: MeasuredInput[],
  ) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ id: 'task' }));
    const entry = route(modelId);
    await createRunwayAdapter({ env: { RUNWAYML_API_SECRET: 'synthetic-key' }, fetch }).submit({
      jobId: '00000000-0000-4000-8000-000000000001',
      route: entry,
      deployment: catalog.deployments.find(({ id }) => id === entry.deploymentId)!,
      input: request(modelId, operation, input),
      ...(measuredInputs ? { measuredInputs } : {}),
    });
    return JSON.parse(fetch.mock.lastCall![1]!.body as string) as Record<string, unknown>;
  };

  it('keeps the shape of the picture in an edit that names none', async () => {
    const ratio = async (modelId: string, input: Input = {}, width?: number, height?: number) => {
      const file = { type: 'image', mediaType: 'image/png', byteLength: 1_000, width, height };
      const args = { prompt, resolution: '2K', references: [image], ...input };
      const measured = [{ ...file, path: 'references[0].asset' } as MeasuredInput];
      return (await sent(modelId, 'image-edit', args, width ? measured : undefined)).ratio;
    };
    // Runway bills "auto" of the GPT models as 4K, and Nano Banana has no "auto".
    for (const [modelId, wide, tall, square] of [
      ['google/nano-banana-2.1', '2752:1536', '1024:4128', '2048:2048'],
      ['openai/gpt-image-2', '2560:1440', '1440:2560', '2560:2560'],
      ['openai/gpt-image-2.5-flare', '2560:1440', '1440:2560', '2560:2560'],
    ] as const) {
      expect(await ratio(modelId, {}, 1920, 1088)).toBe(wide);
      expect(await ratio(modelId, {}, 500, 2000)).toBe(tall);
      expect(await ratio(modelId, { aspectRatio: '1:1' }, 1920, 1088)).toBe(square);
      expect(await ratio(modelId)).toBe(square);
    }
    for (const modelId of ['bytedance/seedream-5.0-pro', 'xai/grok-imagine-image-2.0']) {
      expect(await ratio(modelId)).toBe('auto_2k');
      expect(await ratio(modelId, { aspectRatio: '1:1' })).toBe('2048:2048');
      const fromText = await sent(modelId, 'text-to-image', { prompt, resolution: '2K' });
      expect(fromText.ratio).toBe('2048:2048');
    }
  });

  const preflight = (modelId: string, operation: Operation, input: Input) => {
    const entry = route(modelId);
    return createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'synthetic-key' },
      fetch: vi.fn<typeof fetch>(),
    }).preflight!({
      route: entry,
      deployment: catalog.deployments.find(({ id }) => id === entry.deploymentId)!,
      input: request(modelId, operation, input),
    });
  };

  it('takes the shape of the frame for Seedance, and sends the ratio for its resolution only', async () => {
    for (const modelId of ['bytedance/seedance-2.0', 'bytedance/seedance-2.6']) {
      const input = { firstFrame, resolution: '1080p' };
      expect(issues(modelId, 'image-to-video', input)).toEqual([]);
      expect(await sent(modelId, 'image-to-video', input)).toMatchObject({ ratio: '1920:1080' });
    }
  });

  it('counts Multilingual v2 text in UTF-16 units, as Runway does', () => {
    const speech = (text: string) =>
      preflight('elevenlabs/multilingual-v2', 'text-to-speech', { prompt: text });
    expect(speech('😀'.repeat(501))).toMatch(/at most 1,000 characters/);
    expect(speech('😀'.repeat(500))).toBeNull();
  });

  it('never replaces the quality of GPT Image 2.5', () => {
    const quality = (value: Input['quality']) =>
      preflight('openai/gpt-image-2.5-flare', 'text-to-image', { prompt, quality: value });
    expect(quality('auto')).toMatch(/quality/);
    expect(quality('max')).toBeNull();
  });
});
