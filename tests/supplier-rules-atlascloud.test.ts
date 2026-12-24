import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, Operation } from '@media-router/contracts';
import { parseGenerationRequest, validateRouteInput } from '@media-router/contracts/generation';
import { atlascloudInputRules } from '../packages/contracts/src/route-input-rules/atlascloud.js';
import { createAtlasCloudAdapter } from '../packages/engine/src/atlascloud.js';
import { ELEVENLABS_PRESET_VOICE_IDS } from '../packages/engine/src/elevenlabs.js';
import { inputMediaIssue, type MeasuredInput } from '../packages/engine/src/input-media-rules.js';
import { megabyte } from '../packages/engine/src/units.js';

const files = {
  image: { url: 'https://assets.example.com/a.png' },
  video: { url: 'https://assets.example.com/a.mp4' },
  audio: { url: 'https://assets.example.com/a.mp3' },
  document: { url: 'https://assets.example.com/a.pdf' },
};
const { image, video } = files;
type Input = GenerateInput['input'];
const references = (counts: Partial<Record<keyof typeof files, number>>): Input['references'] =>
  Object.entries(counts).flatMap(([type, count]) =>
    Array.from({ length: count }, () => ({
      type: type as keyof typeof files,
      asset: files[type as keyof typeof files],
    })),
  );
const elements = (count: number, more: object = {}): Input['elements'] =>
  Array.from({ length: count }, (_, index) => ({
    id: `hero-${index}`,
    images: [image, image],
    ...more,
  }));
const text = (length: number) => 'a'.repeat(length);

const standard = 'atlascloud-undisclosed';
const developer = 'atlascloud-developer-undisclosed';
const ultra = 'atlascloud-ultra-undisclosed';
const unitedStates = 'atlascloud-us';

/** Parsed as the API parses it, so the defaults are filled in. */
function context(modelId: string, operation: string, input: Input, deploymentId = standard) {
  const route = catalog.routes.find(
    (entry) => entry.deploymentId === deploymentId && entry.modelId === modelId,
  )!;
  return {
    jobId: '00000000-0000-4000-8000-000000000101',
    route,
    deployment: catalog.deployments.find(({ id }) => id === deploymentId)!,
    input: parseGenerationRequest({
      modelId,
      operation,
      billing: 'managed',
      input: { prompt: 'A boat on a lake', ...input },
    }),
  };
}

let sent: Record<string, unknown> = {};
let maskFile = Buffer.alloc(0);
const adapter = createAtlasCloudAdapter({
  env: { ATLASCLOUD_API_KEY: 'atlas-test' },
  readAsset: async () => ({ bytes: maskFile, mediaType: 'image/png' }),
  fetch: async (_url, init) => {
    sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ code: 200, data: { id: 'prediction' } });
  },
});
async function bodyFor(...request: Parameters<typeof context>) {
  return send(context(...request));
}
async function send(value: ReturnType<typeof context>, measuredInputs?: MeasuredInput[]) {
  expect(validateRouteInput(value.input, value.route)).toEqual([]);
  expect(adapter.preflight!(value)).toBeNull();
  await adapter.submit({ ...value, measuredInputs });
  return sent;
}
const picture = (width?: number, height?: number): MeasuredInput => ({
  path: 'references[0].asset',
  type: 'image',
  mediaType: 'image/png',
  byteLength: 1_000,
  width,
  height,
});

const kling = 'kling/kling-4.0';
const flash = 'kling/kling-4.0-flash';
const omni11 = 'google/gemini-omni-1.1-flash';
const omni12 = 'google/gemini-omni-1.2-flash';
const fullKling = references({ image: 10, video: 3 });

type Refusal = [
  title: string,
  modelId: string,
  operation: string,
  refused: Input,
  taken: Input,
  field: string,
  message: RegExp,
  deploymentId?: string,
];
const refusals: Refusal[] = [
  [
    'a document without thinking',
    'alibaba/wan-3.0',
    'reference-to-video',
    { references: references({ document: 1 }), thinking: false },
    { references: references({ image: 1 }), thinking: false },
    'thinking',
    /document/,
  ],
  ...[standard, developer].map((deploymentId): Refusal => [
    'GPT Image 2 references',
    'openai/gpt-image-2',
    'image-edit',
    { references: references({ image: 11 }) },
    { references: references({ image: 10 }) },
    'references',
    /at most 10 image/,
    deploymentId,
  ]),
  ...['4.5', '4.0'].map((version): Refusal => [
    'Seedream references',
    `bytedance/seedream-${version}`,
    'image-edit',
    { references: references({ image: 11 }) },
    { references: references({ image: 10 }) },
    'references',
    /at most 10 image/,
  ]),
  [
    'H3 Image references on Developer',
    'minimax/h3-image',
    'image-edit',
    { references: references({ image: 9 }) },
    { references: references({ image: 8 }) },
    'references',
    /at most 8 image/,
    developer,
  ],
  [
    'Grok Imagine Image references on Developer',
    'xai/grok-imagine-image-2.0',
    'image-edit',
    { references: references({ image: 4 }) },
    { references: references({ image: 3 }) },
    'references',
    /at most 3 image/,
    developer,
  ],
  [
    'two clips for a long Omni 1.2 video',
    omni12,
    'reference-to-video',
    { duration: 11, references: references({ video: 2 }) },
    { duration: 10, references: references({ video: 2 }) },
    'references',
    /one video reference/,
  ],
  [
    'more than 15 Kling items with frames',
    kling,
    'reference-to-video',
    { references: references({ image: 8, video: 4 }), firstFrame: image, elements: elements(3) },
    { references: references({ image: 8, video: 4 }), firstFrame: image, elements: elements(2) },
    'references',
    /at most 15/,
  ],
  [
    'more than 15 Kling items with a source video',
    flash,
    'video-edit',
    { references: fullKling, sourceVideo: video, elements: elements(2) },
    { references: fullKling, sourceVideo: video, elements: elements(1) },
    'references',
    /at most 15/,
  ],
  [
    'a long Kling element description',
    kling,
    'reference-to-video',
    { elements: elements(1, { description: text(101) }) },
    { elements: elements(1, { description: text(100) }) },
    'elements[0].description',
    /100 characters/,
  ],
  [
    'a Kling keyframe at the end',
    kling,
    'image-to-video',
    { firstFrame: image, keyframes: [{ image, at: 'end' }] },
    { firstFrame: image, keyframes: [{ image }] },
    'keyframes[0].at',
    /lastFrame/,
  ],
  [
    'Seedream 5.0 Lite inputs and outputs',
    'bytedance/seedream-5.0-lite',
    'image-edit',
    { references: references({ image: 10 }), count: 6 },
    { references: references({ image: 10 }), count: 5 },
    'count',
    /count to 5 or less/,
  ],
  ...(
    [
      ['bytedance/seedance-1.0-pro', 'text-to-video', 2_000],
      ['bytedance/seedance-1.0-pro-fast', 'text-to-video', 2_000],
      ['alibaba/happy-horse-1.1', 'text-to-video', 2_500],
      ['alibaba/happy-wan', 'text-to-video', 20_000],
      ['alibaba/happy-wan-prime', 'text-to-video', 20_000],
      ['alibaba/wan-3.0', 'text-to-video', 20_000],
      ['alibaba/wan-3.0-prime', 'text-to-video', 20_000],
      [omni11, 'text-to-video', 20_000],
      [omni12, 'text-to-video', 20_000],
      ['xai/grok-imagine-image-2.0', 'text-to-image', 8_000],
      ['xai/grok-imagine-image-2.0', 'text-to-image', 8_000, developer],
      ['elevenlabs/eleven-v4', 'text-to-speech', 3_000],
      ['elevenlabs/eleven-v4-turbo', 'text-to-speech', 5_000],
    ] as const
  ).map(([modelId, operation, limit, deploymentId]): Refusal => [
    'prompt length',
    modelId,
    operation,
    { prompt: text(limit + 1) },
    { prompt: text(limit) },
    'prompt',
    new RegExp(limit.toLocaleString('en-US')),
    deploymentId,
  ]),
  [
    'a long Kling prompt in Chinese',
    kling,
    'text-to-video',
    { prompt: '雨'.repeat(11_001) },
    { prompt: '雨'.repeat(11_000) },
    'prompt',
    /11,000/,
  ],
  [
    'a long Kling prompt in two languages',
    flash,
    'text-to-video',
    { prompt: '雨'.repeat(5_501) + text(13_000) },
    { prompt: '雨'.repeat(5_500) + text(13_000) },
    'prompt',
    /11,000/,
  ],
  ...[kling, flash, 'bytedance/seedance-1.0-pro', 'bytedance/seedance-1.0-pro-fast'].map(
    (modelId): Refusal => [
      'an automatic video shape',
      modelId,
      'text-to-video',
      { aspectRatio: 'auto' },
      { aspectRatio: '9:16' },
      'aspectRatio',
      /no automatic aspectRatio/,
    ],
  ),
  ...[standard, developer].map((deploymentId): Refusal => [
    'an automatic Grok image shape',
    'xai/grok-imagine-image-2.0',
    'text-to-image',
    { aspectRatio: 'auto' },
    { aspectRatio: '9:16' },
    'aspectRatio',
    /no automatic aspectRatio/,
    deploymentId,
  ]),
  ...(
    [
      ['alibaba/happy-horse-1.1', 'text-to-video', 2 ** 31 - 1],
      ['alibaba/qwen-image-3.0-pro', 'text-to-image', 2 ** 31 - 1],
      ['bytedance/seedance-2.0', 'text-to-video', 2 ** 32 - 1],
      ['bytedance/seedance-2.0', 'text-to-video', 2 ** 32 - 1, unitedStates],
      ['bytedance/seedance-2.0-fast', 'text-to-video', 2 ** 32 - 1],
      ['bytedance/seedance-2.0-mini', 'text-to-video', 2 ** 32 - 1],
    ] as const
  ).map(([modelId, operation, limit, deploymentId]): Refusal => [
    'seed',
    modelId,
    operation,
    { seed: limit + 1 },
    { seed: limit },
    'seed',
    new RegExp(limit.toLocaleString('en-US')),
    deploymentId,
  ]),
  ...(
    [
      ['minimax/h3', standard],
      ['minimax/h3', developer],
      ['minimax/h3-max', standard],
    ] as const
  ).map(([modelId, deploymentId]): Refusal => [
    'a level of prompt expansion',
    modelId,
    'text-to-video',
    { promptExpansion: 'quality' },
    { promptExpansion: true },
    'promptExpansion',
    /true or false/,
    deploymentId,
  ]),
];

describe('Requests that Atlas Cloud would refuse, change or partly ignore', () => {
  it.each(refusals)(
    'refuses %s: %s %s',
    (_title, modelId, operation, refused, taken, field, message, deploymentId) => {
      const bad = context(modelId, operation, refused, deploymentId);
      const [issue, ...others] = validateRouteInput(bad.input, bad.route);
      expect(issue).toMatchObject({ field: `input.${field}` });
      expect(issue!.message).toMatch(message);
      expect(issue!.message).toMatch(/^Atlas Cloud /);
      expect(others).toEqual([]);

      const good = context(modelId, operation, taken, deploymentId);
      expect(validateRouteInput(good.input, good.route)).toEqual([]);
      expect(adapter.preflight!(good)).toBeNull();
    },
  );

  it.each([
    ['minimax/h3-image', 16],
    ['xai/grok-imagine-image-2.0', 5],
  ])('keeps the higher limit for %s on the standard deployment', (modelId, count) => {
    const { input, route } = context(modelId, 'image-edit', {
      references: references({ image: count }),
    });
    expect(validateRouteInput(input, route)).toEqual([]);
  });

  it('takes a request that names no option, for every model with a rule', () => {
    const needed: Partial<Record<Operation, Input>> = {
      'image-to-video': { firstFrame: image },
      'reference-to-video': { references: references({ image: 1 }) },
      'image-edit': { references: references({ image: 1 }) },
      'video-edit': { sourceVideo: video },
      'video-extend': { sourceVideo: video },
    };
    for (const modelId of new Set(atlascloudInputRules.flatMap((rule) => rule.modelIds)))
      for (const route of catalog.routes.filter(
        (entry) => entry.adapter === 'atlascloud' && entry.modelId === modelId,
      ))
        for (const operation of route.operations) {
          const { input } = context(
            modelId,
            operation,
            needed[operation] ?? {},
            route.deploymentId,
          );
          expect(validateRouteInput(input, route), `${route.id} ${operation}`).toEqual([]);
        }
  });
});

describe('What Atlas Cloud is sent', () => {
  it.each(['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'])(
    'turns on the thinking that a document needs for %s',
    async (modelId) => {
      const withDocument = { references: references({ document: 1 }) };
      expect(await bodyFor(modelId, 'reference-to-video', withDocument)).toMatchObject({
        file: files.document.url,
        enable_thinking: true,
      });
      const withImage = { references: references({ image: 1 }) };
      expect(await bodyFor(modelId, 'reference-to-video', withImage)).not.toHaveProperty(
        'enable_thinking',
      );
    },
  );

  it('gives Kling elements with long IDs different names and keeps short ones', async () => {
    const named = (...ids: string[]) => ({
      elements: ids.map((id) => ({ id, images: [image, image] })),
    });
    const blue = 'main_character_in_the_blue_coat';
    expect(
      await bodyFor(kling, 'reference-to-video', named(blue, 'main_character_in_the_red_coat')),
    ).toMatchObject({
      elements: [
        { element_name: 'element_1', element_description: blue },
        { element_name: 'element_2' },
      ],
    });
    expect(await bodyFor(kling, 'reference-to-video', named('hero'))).toMatchObject({
      elements: [{ element_name: 'hero', element_description: 'hero' }],
    });
  });

  it.each([
    ['google/nano-banana-pro', standard, '1K'],
    ['google/nano-banana-pro', developer, '1K'],
    ['google/nano-banana-pro', ultra, '4K'],
    ['google/nano-banana-2', standard, '1K'],
    ['google/nano-banana-2', developer, '1K'],
  ])('lets %s on %s choose the shape for "auto"', async (modelId, deploymentId, resolution) => {
    const input = { resolution, references: references({ image: 1 }) };
    const edit = (aspectRatio: string) =>
      bodyFor(modelId, 'image-edit', { ...input, aspectRatio }, deploymentId);
    expect(await edit('auto')).not.toHaveProperty('aspect_ratio');
    expect(await edit('16:9')).toMatchObject({ aspect_ratio: '16:9' });
  });

  it('gives Nano Banana 3 a mask that is white where ours is see-through', async () => {
    const mask = async (modelId: string, base64: string) => {
      maskFile = Buffer.from(base64, 'base64');
      return bodyFor(modelId, 'image-edit', { references: references({ image: 1 }), mask: image });
    };
    // One see-through pixel, which may change, and one solid pixel.
    const ours =
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGPg5ORk4OTk/A8AAhYBNhaS/9sAAAAASUVORK5CYII=';
    const { mask_image } = await mask('google/nano-banana-3', ours);
    expect(mask_image).toMatch(/^data:image\/png;base64,/);
    const bytes = Buffer.from(String(mask_image).split(',')[1]!, 'base64');
    const row = inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)));
    expect([...row]).toEqual([0, 255, 0]);

    // One black and one white pixel already.
    const theirs =
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAAAAADRSSBWAAAAC0lEQVR42mNg+A8AAQIBANEay48AAAAASUVORK5CYII=';
    expect(await mask('google/nano-banana-3', theirs)).toMatchObject({ mask_image: image.url });
    // GPT Image edits what is see-through, as we do.
    expect(await mask('openai/gpt-image-2.5-sunburst', ours)).toMatchObject({ mask: image.url });

    sent = {};
    await expect(mask('google/nano-banana-3', ours.slice(0, 60))).rejects.toMatchObject({
      field: 'input.mask',
      verifiedZeroBill: true,
      message: expect.stringContaining('nothing was sent to Atlas Cloud'),
    });
    expect(sent).toEqual({});
  });

  it.each([
    ['5.5', '1K', [1920, 1080], '1424*800'],
    ['5.5', '2K', [1000, 1500], '1664*2496'],
    ['5.0-pro', '1.5K', [4000, 3000], '1776*1328'],
    ['5.0-pro', '1K', [1000, 1000], '1024*1024'],
    ['5.0-flash', '2K', [2100, 900], '3136*1344'],
    ['5.0-lite', '3K', [900, 1600], '2304*4096'],
    ['4.5', '4K', [1200, 1190], '4096*4096'],
    ['4.0', '2K', [1080, 1920], '1440*2560'],
  ] as const)(
    'gives a Seedream %s edit at %s of a picture of %j the size %s',
    async (version, resolution, sides, size) => {
      const edit = (aspectRatio?: string, measured: MeasuredInput[] = [picture(...sides)]) =>
        send(
          context(`bytedance/seedream-${version}`, 'image-edit', {
            references: references({ image: 2 }),
            resolution,
            ...(aspectRatio ? { aspectRatio } : {}),
          }),
          measured,
        );
      expect(await edit('auto')).toMatchObject({ size });
      expect(await edit()).toMatchObject({ size });
      const square = (await edit('1:1')).size;
      expect(new Set(String(square).split('*')).size).toBe(1);
      // A picture that could not be measured, as in a job from before we measured any.
      expect(await edit('auto', [])).toMatchObject({ size: square });
      expect(await edit(undefined, [])).toMatchObject({ size: square });
    },
  );

  it('keeps the source shape in a Seedream 5.0 Pro edit, or sends nothing', async () => {
    const edit = (measured: MeasuredInput[]) => {
      const input = { references: references({ image: 1 }), resolution: '2K' };
      const value = { ...input, aspectRatio: 'source' };
      return send(context('bytedance/seedream-5.0-pro', 'image-edit', value), measured);
    };
    expect(await edit([picture(1080, 1920)])).toMatchObject({ size: '1584*2816' });
    sent = {};
    await expect(edit([picture()])).rejects.toMatchObject({
      verifiedZeroBill: true,
      message: expect.stringMatching(/shape of the first image.*Choose an aspectRatio/),
    });
    expect(sent).toEqual({});
  });

  it('leaves out the random seed, which Qwen Image 3.0 Pro does not know as -1', async () => {
    const body = (seed: number) => bodyFor('alibaba/qwen-image-3.0-pro', 'text-to-image', { seed });
    expect(await body(-1)).not.toHaveProperty('seed');
    expect(await body(0)).toMatchObject({ seed: 0 });
  });
});

// https://static.atlascloud.ai/model/schema/elevenlabs-v4-text-to-speech.json and the same for v3
describe('ElevenLabs voices on Atlas Cloud', () => {
  const speech = (modelId: string, voice?: string) =>
    context(modelId, 'text-to-speech', voice ? { voice } : {});
  const voiceSent = async (modelId: string, voice?: string) =>
    (await bodyFor(modelId, 'text-to-speech', voice ? { voice } : {})).voice;

  it.each(['elevenlabs/eleven-v4', 'elevenlabs/eleven-v4-turbo'])(
    'sends %s the names that Atlas Cloud lists',
    async (modelId) => {
      for (const voice of ['George', 'george', 'JBFqnCBsd6RMkjVDRZzb', 'Eldrin'])
        expect(await voiceSent(modelId, voice), voice).toBe('Eldrin');
      expect(await voiceSent(modelId, '6WwXjDDEMyNmFG95zycZ')).toBe('Eldrin');
      // It lists neither of these, and takes any voice of the ElevenLabs Voice Library by its ID.
      expect(await voiceSent(modelId, 'Adam')).toBe('eGSd0uV8dNQnZuEEX9lu');
      expect(await voiceSent(modelId, 'Bella')).toBe('dsigZNN9uZvzbZVKvb6a');
      expect(await voiceSent(modelId)).toBe('Darian');
    },
  );

  it('sends Eleven v3 the IDs that Atlas Cloud lists', async () => {
    for (const voice of ['George', 'JBFqnCBsd6RMkjVDRZzb', 'Eldrin', '6WwXjDDEMyNmFG95zycZ'])
      expect(await voiceSent('elevenlabs/eleven-v3', voice), voice).toBe('6WwXjDDEMyNmFG95zycZ');
    expect(await voiceSent('elevenlabs/eleven-v3')).toBe('OZ0L6eISlOejga3XjDFt');
  });

  it.each(['elevenlabs/eleven-v4', 'elevenlabs/eleven-v4-turbo', 'elevenlabs/eleven-v3'])(
    'names in the price conditions of %s the presets that it refuses',
    (modelId) => {
      const conditions = speech(modelId).route.publishedPricing!.conditions.join(' ');
      for (const [name, id] of Object.entries(ELEVENLABS_PRESET_VOICE_IDS)) {
        const refused = Boolean(adapter.preflight!(speech(modelId, name)));
        expect(Boolean(adapter.preflight!(speech(modelId, id))), name).toBe(refused);
        expect(new RegExp(`except.*\\b${name}\\b`, 'i').test(conditions), name).toBe(refused);
      }
    },
  );

  it.each([
    ['elevenlabs/eleven-v4', 'Callum'],
    ['elevenlabs/eleven-v4', 'NoSuchVoice'],
    ['elevenlabs/eleven-v3', 'Callum'],
    ['elevenlabs/eleven-v3', 'Adam'],
    ['elevenlabs/eleven-v3', 'Bella'],
  ])('refuses on %s the voice %s', (modelId, voice) => {
    expect(adapter.preflight!(speech(modelId, voice))).toMatch(
      new RegExp(`does not have the voice ${voice}.*Eldrin.*Talia`),
    );
  });
});

describe('Clips that Atlas Cloud would refuse', () => {
  type Clips = { path?: string; type?: 'video' | 'audio'; seconds: number[] };
  const measured = ({ path = 'references', type = 'video', seconds }: Clips): MeasuredInput[] =>
    seconds.map((durationSeconds, index) => ({
      path:
        path === 'references'
          ? `references[${index}].asset`
          : path === 'elements'
            ? `elements[${index}].video`
            : path,
      type,
      mediaType: type === 'video' ? 'video/mp4' : 'audio/mpeg',
      byteLength: megabyte,
      durationSeconds,
    }));
  const reference = 'reference-to-video';
  const edit = 'video-edit';
  const extend = 'video-extend';
  const source = 'sourceVideo';
  const audio = 'audio';

  it.each<[string, Operation, Clips, Clips, string?]>([
    [omni11, reference, { seconds: [5] }, { seconds: [3, 3, 3] }],
    [omni12, reference, { seconds: [5] }, { seconds: [3, 3, 3] }],
    [omni11, edit, { path: source, seconds: [11] }, { path: source, seconds: [10] }],
    [omni11, extend, { path: source, seconds: [11] }, { path: source, seconds: [10] }],
    [omni12, edit, { path: source, seconds: [16] }, { path: source, seconds: [15] }],
    [omni12, edit, { path: source, seconds: [2] }, { path: source, seconds: [3] }],
    [
      'xai/grok-imagine-video',
      edit,
      { path: source, seconds: [9] },
      { path: source, seconds: [8.7] },
    ],
    [
      'xai/grok-imagine-video',
      extend,
      { path: source, seconds: [16] },
      { path: source, seconds: [15] },
    ],
    [
      'xai/grok-imagine-video',
      extend,
      { path: source, seconds: [1] },
      { path: source, seconds: [2] },
    ],
    ['bfl/flux-3-video', edit, { path: source, seconds: [20] }, { path: source, seconds: [15] }],
    ['bfl/flux-3-video', extend, { path: source, seconds: [20] }, { path: source, seconds: [15] }],
    [kling, reference, { seconds: [2] }, { seconds: [3] }],
    [kling, reference, { seconds: [16, 15] }, { seconds: [15, 15] }],
    [kling, edit, { path: source, seconds: [31] }, { path: source, seconds: [30] }],
    [kling, edit, { seconds: [16, 15] }, { seconds: [15, 15] }],
    [
      kling,
      reference,
      { path: 'elements', seconds: [9] },
      { path: 'elements', seconds: [8, 8, 8] },
    ],
    [flash, reference, { seconds: [11, 10] }, { seconds: [10, 10] }],
    [flash, edit, { path: source, seconds: [21] }, { path: source, seconds: [20] }],
    [flash, edit, { seconds: [11, 10] }, { seconds: [10, 10] }],
    ['bytedance/seedance-2.0', reference, { seconds: [10, 10] }, { seconds: [8, 7] }],
    ['bytedance/seedance-2.0', reference, { seconds: [1] }, { seconds: [2] }, unitedStates],
    [
      'bytedance/seedance-2.0-fast',
      reference,
      { type: audio, seconds: [16] },
      { type: audio, seconds: [15] },
    ],
    ['bytedance/seedance-2.0-mini', reference, { seconds: [16] }, { seconds: [15] }],
    ['bytedance/seedance-2.5', reference, { seconds: [16, 15] }, { seconds: [15, 15] }],
    [
      'bytedance/seedance-2.5',
      edit,
      { path: source, seconds: [3] },
      { path: source, seconds: [4] },
      unitedStates,
    ],
    [
      'bytedance/seedance-2.5-flash',
      extend,
      { path: source, seconds: [31] },
      { path: source, seconds: [2] },
    ],
    ...['minimax/h3', 'minimax/h3-max'].flatMap((modelId): [string, Operation, Clips, Clips][] => [
      [modelId, reference, { seconds: [8, 8] }, { seconds: [8, 7] }],
      [modelId, reference, { type: audio, seconds: [1] }, { type: audio, seconds: [2] }],
    ]),
    ...['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'].flatMap(
      (modelId): [string, Operation, Clips, Clips][] => [
        [modelId, reference, { seconds: [8, 8] }, { seconds: [8, 7] }],
        [modelId, reference, { type: audio, seconds: [8, 8] }, { type: audio, seconds: [1] }],
      ],
    ),
    ['alibaba/happy-wan', reference, { seconds: [23, 23] }, { seconds: [23, 22] }],
    [
      'alibaba/happy-wan',
      edit,
      { type: audio, seconds: [23, 23] },
      { type: audio, seconds: [23, 22] },
    ],
    [
      'alibaba/happy-wan-prime',
      extend,
      { path: source, seconds: [46] },
      { path: source, seconds: [45] },
    ],
  ])('checks clip lengths for %s %s: %j', (modelId, operation, refused, taken, deploymentId) => {
    const route = catalog.routes.find(
      (entry) => entry.modelId === modelId && entry.deploymentId === (deploymentId ?? standard),
    )!;
    expect(inputMediaIssue(route, operation, measured(refused))?.message).toMatch(
      /^Atlas Cloud takes .* seconds/,
    );
    expect(inputMediaIssue(route, operation, measured(taken))).toBeNull();
  });

  it('takes long H3 clips on Developer, whose page gives no length', () => {
    const { route } = context(
      'minimax/h3',
      reference,
      { references: references({ video: 1 }) },
      developer,
    );
    expect(inputMediaIssue(route, reference, measured({ seconds: [20] }))).toBeNull();
  });

  it('takes FLUX 3 source videos of up to 50 MB', () => {
    const route = context('bfl/flux-3-video', edit, { sourceVideo: video }).route;
    const [file] = measured({ path: source, seconds: [5] });
    const issue = (byteLength: number) => inputMediaIssue(route, edit, [{ ...file!, byteLength }]);
    expect(issue(50 * megabyte + 1)?.message).toMatch(/up to 50 MB/);
    expect(issue(50 * megabyte)).toBeNull();
  });
});

describe('Pictures that Atlas Cloud would refuse or change', () => {
  const routeFor = (modelId: string) =>
    catalog.routes.find((entry) => entry.modelId === modelId && entry.deploymentId === standard)!;

  it('makes 8K with Nano Banana 3 only from a picture that is 2K already', () => {
    const upscale = (resolution: string, file: MeasuredInput) =>
      inputMediaIssue(routeFor('google/nano-banana-3'), 'image-upscale', [file], { resolution })
        ?.message ?? null;
    expect(upscale('8K', picture(1024, 1024))).toMatch(
      /^Atlas Cloud .*to 8K.*Upscale it to 2K first/,
    );
    for (const file of [picture(2048, 2048), picture(1600, 1300), picture(4096, 512), picture()])
      expect(upscale('8K', file)).toBeNull();
    expect(upscale('4K', picture(1024, 1024))).toBeNull();
  });

  it('keeps the shape of the source with Seedream 5.0 Pro only above 1K', () => {
    const modelId = 'bytedance/seedream-5.0-pro';
    const edit = (input: Input, file: MeasuredInput) => {
      const pictures = references({ image: 1 });
      const args = context(modelId, 'image-edit', { references: pictures, ...input }).input.input;
      return inputMediaIssue(routeFor(modelId), 'image-edit', [file], args)?.message ?? null;
    };
    const source = { aspectRatio: 'source' };
    expect(edit(source, picture(1920, 1080))).toMatch(
      /^Atlas Cloud .*only square.*resolution to 1\.5K or 2K/,
    );
    expect(edit(source, picture(1100, 1000))).toBeNull();
    expect(edit(source, picture())).toBeNull();
    expect(edit({ ...source, resolution: '1.5K' }, picture(1920, 1080))).toBeNull();
    expect(edit({ aspectRatio: 'auto' }, picture(1920, 1080))).toBeNull();
    expect(edit({}, picture(1920, 1080))).toBeNull();
  });
});

describe('Files that Atlas Cloud would refuse', () => {
  type File = Partial<MeasuredInput>;
  type Limit = [refused: File, taken: File, message: RegExp];
  const measured = (file: File): MeasuredInput => ({
    path: 'references[0].asset',
    type: 'image',
    mediaType: 'image/png',
    byteLength: megabyte,
    ...file,
  });
  const routeFor = (modelId: string, deploymentId = standard) =>
    catalog.routes.find(
      (entry) => entry.modelId === modelId && entry.deploymentId === deploymentId,
    )!;
  const first: File = { path: 'firstFrame' };
  const last: File = { path: 'lastFrame' };
  const clip: File = { type: 'video', mediaType: 'video/mp4' };
  const source: File = { ...clip, path: 'sourceVideo' };
  const sound: File = { type: 'audio', mediaType: 'audio/mpeg' };
  const size = (width: number, height: number): File => ({ width, height });

  const upTo = (count: number): Limit => [
    { byteLength: count * megabyte + 1 },
    { byteLength: count * megabyte },
    new RegExp(`up to ${count} MB`),
  ];
  const atLeast = (side: number): Limit => [
    size(side - 1, side),
    size(side, side),
    new RegExp(`at least ${side} pixels`),
  ];
  const atMost = (side: number): Limit => [
    size(side + 1, side / 2),
    size(side, side / 2),
    new RegExp(`at most ${side.toLocaleString('en-US')} pixels`),
  ];
  const shape = (ratio: number, side = 400): Limit[] => [
    [size(side * ratio + 1, side), size(side * ratio, side), /times as wide/],
    [size(side, side * ratio + 1), size(side, side * ratio), /times as wide/],
  ];
  const type = (refused: string, taken: string, message: RegExp): Limit => [
    { mediaType: refused },
    { mediaType: taken },
    message,
  ];
  const jpegOrPng = type('image/webp', 'image/jpeg', /as JPEG or PNG/);
  const mp4OrMov = type('video/webm', 'video/quicktime', /as MP4 or MOV/);
  const onlyMp4 = type('video/quicktime', 'video/mp4', /as MP4/);
  const wavOrMp3 = type('audio/ogg', 'audio/wav', /as WAV or MP3/);

  const i2v = 'image-to-video';
  const r2v = 'reference-to-video';
  const edit = 'video-edit';
  const extend = 'video-extend';
  const seedance20 = ['', '-fast', '-mini'].map((name) => `bytedance/seedance-2.0${name}`);
  const seedance25 = ['bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash'];
  const seedanceImage = [upTo(30), atLeast(300), atMost(6000)];
  const klingClip: Limit[] = [mp4OrMov, atLeast(700), atMost(4553)];
  const wanImage = [atLeast(240), atMost(8000), ...shape(8)];
  const wanClip = [mp4OrMov, atLeast(240), atMost(4096)];
  const h3Picture = [atLeast(256), atMost(5760), ...shape(2.5)];

  const rows: [string[], Operation, File[], Limit[], string?][] = [
    [[kling, flash], i2v, [first], [jpegOrPng, upTo(30), atLeast(300), ...shape(2.5)]],
    [[kling, flash], r2v, [clip], klingClip],
    [[kling, flash], edit, [source], klingClip],
    [[flash], edit, [clip], [...klingClip, [{ durationSeconds: 2 }, { durationSeconds: 3 }, /3/]]],
    [[...seedance20, ...seedance25], i2v, [first, last], seedanceImage],
    [[...seedance20, ...seedance25], r2v, [{}], seedanceImage],
    [
      ['bytedance/seedance-2.0', 'bytedance/seedance-2.5'],
      i2v,
      [first],
      seedanceImage,
      unitedStates,
    ],
    [seedance25, edit, [{}], seedanceImage],
    [
      seedance20,
      r2v,
      [clip],
      [
        mp4OrMov,
        upTo(50),
        [size(848, 480), size(852, 480), /at least 407,696 pixels/],
        [size(1920, 1090), size(1920, 1088), /at most 2,088,960 pixels/],
        ...shape(2.5, 800),
      ],
    ],
    ...([r2v, edit, extend] as const).map((operation): (typeof rows)[number] => [
      seedance25,
      operation,
      [operation === r2v ? clip : source],
      [
        mp4OrMov,
        [size(848, 480), size(852, 480), /at least 407,696 pixels/],
        [size(4096, 2162), size(4096, 2160), /at most 8,847,360 pixels/],
        ...shape(2.5, 800),
      ],
    ]),
    [[...seedance20, ...seedance25], r2v, [sound], [wavOrMp3, upTo(15)]],
    [seedance25, edit, [sound], [wavOrMp3, upTo(15)]],
    [['bytedance/seedance-1.0-pro'], i2v, [first, last], [upTo(10)]],
    [['bytedance/seedance-1.0-pro-fast'], i2v, [first], [upTo(10)]],
    [['alibaba/happy-horse-1.1'], i2v, [first], [upTo(20), atLeast(300), ...shape(2.5)]],
    [['alibaba/happy-horse-1.1'], r2v, [{}], [upTo(20), atLeast(400)]],
    ...['alibaba/happy-wan', 'alibaba/happy-wan-prime'].flatMap((modelId): typeof rows => [
      [[modelId], i2v, [first, last], [upTo(30), ...wanImage]],
      [[modelId], r2v, [{}], [upTo(30), ...wanImage]],
      [[modelId], edit, [{}], [upTo(30), ...wanImage]],
      [[modelId], r2v, [clip], [...wanClip, ...shape(8)]],
      [[modelId], edit, [source], [...wanClip, ...shape(8)]],
      [[modelId], extend, [source], [...wanClip, ...shape(8)]],
      [[modelId], r2v, [sound], [wavOrMp3, upTo(15)]],
      [[modelId], edit, [sound], [wavOrMp3, upTo(15)]],
    ]),
    ...['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'].flatMap((modelId): typeof rows => [
      [[modelId], i2v, [first, last], [upTo(20), ...wanImage]],
      [[modelId], r2v, [{}], [upTo(20), ...wanImage]],
      [[modelId], r2v, [clip], wanClip],
      [[modelId], r2v, [sound], [wavOrMp3, upTo(15)]],
    ]),
    [['minimax/h3', 'minimax/h3-max'], r2v, [{}], [upTo(30), ...h3Picture]],
    [['minimax/h3', 'minimax/h3-max'], r2v, [clip], [mp4OrMov, upTo(50), ...h3Picture]],
    [['minimax/h3', 'minimax/h3-max'], r2v, [sound], [wavOrMp3, upTo(15)]],
    [['minimax/h3'], r2v, [clip], [mp4OrMov], developer],
    [['minimax/h3'], r2v, [sound], [wavOrMp3], developer],
    [[omni11, omni12], i2v, [first, last], [upTo(20)]],
    [[omni11, omni12], r2v, [{}], [upTo(20)]],
    [[omni11, omni12], r2v, [clip], [onlyMp4]],
    ...([edit, extend] as const).flatMap((operation): typeof rows => [
      [[omni11, omni12], operation, [{}], [upTo(20)]],
      [
        [omni11, omni12, 'bfl/flux-3-video', 'xai/grok-imagine-video'],
        operation,
        [source],
        [onlyMp4],
      ],
    ]),
    [['xai/grok-imagine-video-1.5-lite'], i2v, [first], [upTo(20)]],
    [['xai/grok-imagine-video-1.5-lite'], i2v, [first], [upTo(20)], developer],
    ...([standard, developer] as const).map((deploymentId): (typeof rows)[number] => [
      deploymentId === standard
        ? ['minimax/h3-image', 'minimax/h3-image-highspeed']
        : ['minimax/h3-image'],
      'image-edit',
      [{}],
      [upTo(64), atLeast(128), atMost(8192), ...shape(4)],
      deploymentId,
    ]),
    [['bfl/flux-3-image'], 'image-edit', [{}], [atLeast(256)]],
    [
      ['kling/kling-image-4.0'],
      'image-edit',
      [{}],
      [jpegOrPng, upTo(30), atLeast(300), ...shape(2.5)],
    ],
    [['google/nano-banana-3', 'google/nano-banana-2.1'], 'image-edit', [{}], [upTo(7)]],
    [['google/nano-banana-2.1'], 'image-edit', [{}], [upTo(7)], developer],
    [
      ['google/nano-banana-3'],
      'image-upscale',
      [{}],
      [
        atLeast(16),
        [size(16_385, 4000), size(16_384, 4000), /at most 16,384 pixels/],
        [size(8193, 8192), size(8192, 8192), /at most 67,108,864 pixels/],
        ...shape(8),
      ],
    ],
    [
      ['bytedance/seedream-5.5'],
      'image-edit',
      [{}],
      [upTo(30), atLeast(15), [size(6001, 6000), size(6000, 6000), /36,000,000/], ...shape(16)],
    ],
    [
      ['bytedance/seedream-5.0-pro'],
      'image-edit',
      [{}],
      [upTo(30), [size(6001, 6000), size(6000, 6000), /36,000,000/], ...shape(16)],
    ],
    [['alibaba/qwen-image-3.0-pro'], 'image-edit', [{}], [upTo(10)]],
    [
      ['bytedance/seed-audio-1.5'],
      'voice-cloning',
      [sound],
      [
        wavOrMp3,
        upTo(15),
        [{ durationSeconds: 1 }, { durationSeconds: 2 }, /at least 2 seconds/],
        [{ durationSeconds: 31 }, { durationSeconds: 30 }, /at most 30 seconds/],
      ],
    ],
    [
      ['bytedance/seed-audio-1.5'],
      'image-to-audio',
      [{}],
      [upTo(10), atLeast(300), atMost(6000), ...shape(2.5)],
    ],
  ];
  it.each(
    rows.flatMap(([modelIds, operation, files, limits, deploymentId = standard]) =>
      modelIds.flatMap((modelId) =>
        files.map((file) => ({ modelId, operation, file, limits, deploymentId })),
      ),
    ),
  )(
    'checks files for $modelId $operation on $deploymentId: $file',
    ({ modelId, operation, file, limits, deploymentId }) => {
      const issue = (more: File) =>
        inputMediaIssue(routeFor(modelId, deploymentId), operation, [
          measured({ ...file, ...more }),
        ]);
      for (const [refused, taken, message] of limits) {
        expect(issue(refused)?.message ?? `takes ${JSON.stringify(refused)}`).toMatch(message);
        expect(issue(taken)).toBeNull();
      }
      // What could not be measured passes.
      expect(issue({})).toBeNull();
    },
  );

  it.each<[string, string, Operation, File, string?]>([
    ['the last frame of Kling 4.0', kling, i2v, { ...last, ...size(200, 900) }],
    ['a keyframe of Kling 4.0', kling, i2v, { path: 'keyframes[0].image', ...size(200, 900) }],
    ['a reference image of Kling 4.0', kling, r2v, { mediaType: 'image/webp', ...size(200, 900) }],
    ['a reference clip to edit with Kling 4.0', kling, edit, { ...clip, ...size(640, 360) }],
    ['the first frame of H3', 'minimax/h3', i2v, { ...first, ...size(200, 900) }],
    ['a picture for H3 on Developer', 'minimax/h3', r2v, size(200, 900), developer],
  ])('takes %s, for which it names no limit', (_name, modelId, operation, file, deploymentId) => {
    expect(
      inputMediaIssue(routeFor(modelId, deploymentId), operation, [measured(file)]),
    ).toBeNull();
  });

  it.each(['google/nano-banana-3', 'openai/gpt-image-2.5-flare', 'openai/gpt-image-2.6-sunburst'])(
    'needs a mask for %s that is as large as the first image',
    (modelId) => {
      const issue = (mask: File) =>
        inputMediaIssue(routeFor(modelId), 'image-edit', [
          measured(size(1536, 1024)),
          measured({ path: 'references[1].asset', ...size(800, 600) }),
          measured({ path: 'mask', ...mask }),
        ]);
      expect(issue(size(1024, 1024))).toEqual({
        path: 'mask',
        message:
          'Atlas Cloud needs a mask of the same size as the first image. input.mask is 1024x1024 and that image is 1536x1024.',
      });
      expect(issue(size(1536, 1024))).toBeNull();
      // A phone photo can be stored on its side.
      expect(issue(size(1024, 1536))).toBeNull();
      expect(issue({})).toBeNull();
    },
  );

  it('keeps the shape of a long image with H3 Image on Developer only up to 3:1', () => {
    const issue = (args: Input, file: File, deploymentId = developer) =>
      inputMediaIssue(
        routeFor('minimax/h3-image', deploymentId),
        'image-edit',
        [measured(file)],
        args,
      );
    for (const aspectRatio of ['source', 'auto']) {
      for (const [long, taken] of [
        [size(1201, 400), size(1200, 400)],
        [size(400, 1201), size(400, 1200)],
      ] as const) {
        expect(issue({ aspectRatio }, long)?.message).toMatch(/^Atlas Cloud .*1:3 and 3:1.*size/);
        expect(issue({ aspectRatio }, taken)).toBeNull();
        expect(issue({ aspectRatio, size: { width: 2048, height: 2048 } }, long)).toBeNull();
        expect(issue({ aspectRatio }, long, standard)).toBeNull();
      }
    }
    expect(issue({}, size(1600, 400))).toBeNull();
  });

  it.each(['bytedance/seedream-5.0-pro', 'bytedance/seedream-5.0-flash'])(
    'makes a transparent background with %s only from a picture that can have transparency',
    (modelId) => {
      const issue = (file: File, background = 'transparent') =>
        inputMediaIssue(routeFor(modelId), 'image-edit', [measured(file)], {
          background,
        } as GenerateInput['input']);
      const message = expect.stringMatching(/^Atlas Cloud needs .*Seedream 5\.5/);
      for (const file of [{ mediaType: 'image/jpeg' }, { hasAlpha: false }]) {
        expect(issue(file)).toEqual({ path: 'references[0].asset', message });
        expect(issue(file, 'opaque')).toBeNull();
      }
      for (const file of [{ hasAlpha: true }, {}, { mediaType: 'image/webp' }])
        expect(issue(file)).toBeNull();
    },
  );
});
