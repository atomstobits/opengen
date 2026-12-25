import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { catalog, planGeneration } from '@media-router/catalog';
import type { GenerateInput, Route } from '@media-router/contracts';
import { validateRouteInput } from '@media-router/contracts/generation';
import {
  routeInputRules,
  ruleIssues,
  type RouteInputRule,
} from '../packages/contracts/src/route-input-rules.js';
import {
  inputMediaIssue,
  inputMediaRules,
  mediaRuleIssue,
  type InputMediaRule,
  type MeasuredInput,
} from '../packages/engine/src/input-media-rules.js';

const picture = { url: 'https://example.com/a.png' };
const route = (adapter: string, modelId: string, operation: string): Route =>
  catalog.routes.find(
    (entry) =>
      entry.adapter === adapter &&
      entry.modelId === modelId &&
      entry.operations.includes(operation as GenerateInput['operation']),
  )!;
const kling = (element: Record<string, unknown>): GenerateInput => ({
  modelId: 'kling/kling-4.0',
  operation: 'reference-to-video',
  billing: 'managed',
  input: {
    prompt: '@hero walks through the rain',
    duration: 5,
    resolution: '720p',
    aspectRatio: '16:9',
    elements: [{ id: 'hero', ...element }],
  } as GenerateInput['input'],
});

describe('Rules for what a supplier accepts', () => {
  const pika = route('pika', 'kling/kling-4.0', 'reference-to-video');

  it('refuses a Pika Kling 4.0 character with one picture and says what to change', () => {
    const [issue] = validateRouteInput(kling({ images: [picture] }), pika);
    expect(issue).toMatchObject({ field: 'input.elements[0].images', limit: '2..4', received: 1 });
    expect(issue!.message).toMatch(/2 to 4 pictures/);
    expect(issue!.message).toMatch(/input\.references/);
  });

  it('refuses a voice that Pika would never get', () => {
    const images = [picture, picture];
    expect(validateRouteInput(kling({ images }), pika)).toEqual([]);
    expect(validateRouteInput(kling({ images, voice: picture }), pika)[0]).toMatchObject({
      code: 'unsupported_argument',
      field: 'input.elements[0].voice',
    });
  });

  it('leaves the refused route out of the plan and names the reason', () => {
    const plan = planGeneration(kling({ images: [picture] }), {
      executableRouteIds: catalog.routes.map(({ id }) => id),
    });
    const refused = plan.candidates.find(({ routeId }) => routeId === pika.id)!;
    expect(refused).toMatchObject({ executable: false });
    expect(refused.reason).toMatch(/2 to 4 pictures/);
  });

  it('refuses seed on Runway TRELLIS 2 during planning while enforcing fal 3D/world seed caps', () => {
    const runwayTrellis = route('runway', 'microsoft/trellis-2', 'image-to-3d');
    const falTrellisRetexture = route('fal', 'microsoft/trellis-2', '3d-retexture');
    const falDirector = route('fal', 'minimax/h3-max-director', 'world-session');

    const withSeed: GenerateInput = {
      modelId: 'microsoft/trellis-2',
      operation: 'image-to-3d',
      billing: 'managed',
      input: { references: [{ type: 'image', asset: picture }], seed: 42 },
    };
    const [runwayIssue] = validateRouteInput(withSeed, runwayTrellis);
    expect(runwayIssue).toMatchObject({
      code: 'unsupported_argument',
      field: 'input.seed',
    });
    expect(runwayIssue!.message).toContain('Leave seed out, or route via fal');

    const plan = planGeneration(withSeed, {
      executableRouteIds: catalog.routes.map(({ id }) => id),
    });
    const runwayCandidate = plan.candidates.find(({ routeId }) => routeId === runwayTrellis.id)!;
    expect(runwayCandidate).toMatchObject({ executable: false });
    expect(runwayCandidate.reason).toContain('Leave seed out, or route via fal');
    expect(plan.selectedRouteId).toBe('fal-undisclosed/microsoft-trellis-2');

    // fal TRELLIS 2 3d-retexture & fal world routes enforce 32-bit signed seed max
    expect(
      validateRouteInput(
        {
          modelId: 'microsoft/trellis-2',
          operation: '3d-retexture',
          billing: 'managed',
          input: {
            sourceMesh: { url: 'https://example.com/mesh.glb' },
            references: [{ type: 'image', asset: picture }],
            seed: 2_147_483_648,
          },
        },
        falTrellisRetexture,
      )[0],
    ).toMatchObject({ field: 'input.seed' });
    expect(
      validateRouteInput(
        {
          modelId: 'minimax/h3-max-director',
          operation: 'world-session',
          billing: 'managed',
          input: { prompt: 'Rainy street', maxDurationSeconds: 60, seed: 2_147_483_648 },
        },
        falDirector,
      )[0],
    ).toMatchObject({ field: 'input.seed' });
  });

  const request = (input: Record<string, unknown>, operation = 'text-to-video'): GenerateInput =>
    ({ modelId: 'maker/model', operation, billing: 'managed', input }) as GenerateInput;
  const rule = (value: Partial<RouteInputRule>): RouteInputRule => ({
    modelIds: ['maker/model'],
    source: { url: 'https://example.com', checkedAt: '2026-12-23' },
    ...value,
  });
  const fields = (value: Partial<RouteInputRule>, input: Record<string, unknown>) =>
    ruleIssues('Supplier', rule(value), request(input)).map((issue) => issue.field);

  it.each([
    [{ prompt: { required: true } }, { prompt: '  ' }, { prompt: 'a' }, 'input.prompt'],
    [{ prompt: { min: 3 } }, { prompt: 'ab' }, { prompt: 'abc' }, 'input.prompt'],
    [{ prompt: { max: 3 } }, { prompt: 'abcd' }, { prompt: 'abc' }, 'input.prompt'],
    [
      { prompt: { max: 5, maxNonEnglish: 2 } },
      { prompt: '雨の街' },
      { prompt: 'café' },
      'input.prompt',
    ],
    [
      { negativePromptMax: 2 },
      { negativePrompt: 'abc' },
      { negativePrompt: 'ab' },
      'input.negativePrompt',
    ],
    [{ seed: { min: 0, max: 9 } }, { seed: -1 }, { seed: 9 }, 'input.seed'],
    [
      { shotPromptMax: 2 },
      { shots: [{ prompt: 'abc', duration: 1 }] },
      { shots: [{ prompt: 'ab', duration: 1 }] },
      'input.shots[0].prompt',
    ],
    [
      { references: { image: 1 } },
      { references: [{ type: 'image' }, { type: 'image' }] },
      { references: [{ type: 'image' }] },
      'input.references',
    ],
    [
      { references: { total: 1 } },
      { references: [{ type: 'image' }, { type: 'video' }] },
      { references: [{ type: 'video' }] },
      'input.references',
    ],
    [
      { references: { audioAlone: false } },
      { references: [{ type: 'audio' }] },
      { references: [{ type: 'audio' }, { type: 'image' }] },
      'input.references',
    ],
    [
      { voices: { names: ['Ann'], pattern: /^voice_[a-f0-9]{4}$/ } },
      { voice: 'George' },
      { voice: 'voice_00ff' },
      'input.voice',
    ],
    [{ refuse: { duration: 'The model picks it.' } }, { duration: 5 }, {}, 'input.duration'],
  ] as const)('checks %j', (value, bad, good, field) => {
    expect(fields(value as Partial<RouteInputRule>, bad)).toEqual([field]);
    expect(fields(value as Partial<RouteInputRule>, good)).toEqual([]);
  });

  it('counts an emoji as one character, as suppliers do', () => {
    const [issue] = ruleIssues(
      'Supplier',
      rule({ prompt: { max: 3 } }),
      request({ prompt: '🌧🌧🌧🌧' }),
    );
    expect(issue).toMatchObject({ limit: 3, received: 4 });
    expect(fields({ prompt: { max: 3 } }, { prompt: '🌧🌧🌧' })).toEqual([]);
    expect(fields({ prompt: { min: 3 } }, { prompt: '🌧🌧' })).toEqual(['input.prompt']);
    expect(fields({ negativePromptMax: 3 }, { negativePrompt: '🌧🌧🌧' })).toEqual([]);
    expect(fields({ shotPromptMax: 3 }, { shots: [{ prompt: '🌧🌧🌧' }] })).toEqual([]);
  });

  it('does not ask for a prompt that a draft already has', () => {
    expect(fields({ prompt: { required: true } }, { draftJobId: 'x' })).toEqual([]);
  });

  it('points every rule at a model, an operation and a source that exist', () => {
    const everyRule = [
      ...Object.entries(routeInputRules).flatMap(([adapter, rules]) =>
        rules!.map((entry) => ({ adapter, entry })),
      ),
      ...Object.entries(inputMediaRules).flatMap(([adapter, rules]) =>
        rules!.map((entry) => ({ adapter, entry })),
      ),
    ];
    expect(everyRule.length).toBeGreaterThan(0);
    for (const { adapter, entry } of everyRule) {
      expect(entry.source.url).toMatch(/^https:\/\//);
      expect(entry.source.checkedAt).toMatch(/^20\d\d-\d\d-\d\d$/);
      for (const modelId of entry.modelIds)
        for (const operation of entry.operations ?? [undefined])
          expect(
            catalog.routes.some(
              (item) =>
                item.adapter === adapter &&
                item.modelId === modelId &&
                (!operation || item.operations.includes(operation)) &&
                (!entry.deploymentIds || entry.deploymentIds.includes(item.deploymentId)),
            ),
            `${adapter} ${modelId} ${operation ?? ''}`,
          ).toBe(true);
    }
  });
});

describe('Rules for the files a supplier accepts', () => {
  const file = (value: Partial<MeasuredInput>): MeasuredInput => ({
    path: 'references[0].asset',
    type: 'video',
    mediaType: 'video/mp4',
    byteLength: 1_000_000,
    ...value,
  });
  const rule = (value: Partial<InputMediaRule>): InputMediaRule => ({
    modelIds: ['maker/model'],
    source: { url: 'https://example.com', checkedAt: '2026-12-23' },
    ...value,
  });
  const message = (value: Partial<InputMediaRule>, ...files: Partial<MeasuredInput>[]) =>
    mediaRuleIssue('Supplier', rule(value), files.map(file))?.message ?? null;

  it('names the file, what was measured and the limit', () => {
    expect(message({ video: { maxSeconds: 15 } }, { durationSeconds: 45.2 })).toBe(
      'Supplier takes videos of at most 15 seconds. input.references[0].asset has 45.2 seconds.',
    );
    expect(message({ video: { mediaTypes: ['video/mp4'] } }, { mediaType: 'video/webm' })).toBe(
      'Supplier takes videos as MP4. input.references[0].asset is WebM.',
    );
  });

  it.each([
    [{ video: { minSeconds: 3 } }, { durationSeconds: 2 }, { durationSeconds: 3 }],
    [{ video: { maxBytes: 10 } }, { byteLength: 11 }, { byteLength: 10 }],
    [{ video: { minSide: 300 } }, { width: 640, height: 299 }, { width: 640, height: 300 }],
    [{ video: { maxSide: 600 } }, { width: 640, height: 299 }, { width: 600, height: 300 }],
    [{ video: { minPixels: 100 } }, { width: 9, height: 9 }, { width: 10, height: 10 }],
    [{ video: { maxPixels: 100 } }, { width: 11, height: 10 }, { width: 10, height: 10 }],
    [{ video: { ratio: [0.4, 2.5] } }, { width: 30, height: 10 }, { width: 25, height: 10 }],
  ] as const)('checks %j', (value, bad, good) => {
    expect(message(value as Partial<InputMediaRule>, bad)).not.toBeNull();
    expect(message(value as Partial<InputMediaRule>, good)).toBeNull();
  });

  it('adds up the seconds of all clips', () => {
    const clip = { durationSeconds: 10 };
    expect(message({ video: { totalSeconds: 15 } }, clip, clip)).toMatch(/20 seconds in total/);
    expect(message({ video: { totalSeconds: 20 } }, clip, clip)).toBeNull();
  });

  it('lets a file through when its size or length could not be measured', () => {
    expect(message({ video: { maxSeconds: 1, minSide: 300, ratio: [1, 1] } }, {})).toBeNull();
  });

  it('forgives a tenth of a second, which encoders add', () => {
    expect(message({ video: { maxSeconds: 15 } }, { durationSeconds: 15.08 })).toBeNull();
  });

  it('checks only the inputs that a rule is about', () => {
    const value = { paths: ['sourceVideo'] as const, video: { maxSeconds: 5 } };
    expect(message(value, { durationSeconds: 9 })).toBeNull();
    expect(message(value, { path: 'sourceVideo', durationSeconds: 9 })).not.toBeNull();
  });

  // Vitest turns a constant that is read too early into undefined, where Node refuses to start.
  it('loads in Node outside the test runner', () => {
    const file = new URL('../packages/engine/src/input-media-rules.ts', import.meta.url);
    const script = `await import(${JSON.stringify(file.href)}); console.log('loaded');`;
    const output = execFileSync(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', stdio: 'pipe' },
    );
    expect(output).toContain('loaded');
  }, 60_000);

  it('gives every size limit as a number', () => {
    for (const rules of Object.values(inputMediaRules))
      for (const { modelIds, image, video, audio } of rules!)
        for (const limits of [image, video, audio])
          for (const [name, limit] of Object.entries(limits ?? {}))
            if (typeof limit === 'number')
              expect(Number.isFinite(limit), `${modelIds.join(', ')} ${name}`).toBe(true);
  });

  it('refuses a picture that is too large for the supplier', () => {
    const pika = route('pika', 'kling/kling-4.0', 'reference-to-video');
    const megabytes = (value: number) =>
      inputMediaIssue(pika, 'reference-to-video', [
        file({
          path: 'elements[0].images[0]',
          type: 'image',
          mediaType: 'image/png',
          byteLength: value * 1024 * 1024,
        }),
      ])?.message ?? null;
    expect(megabytes(10)).toBeNull();
    expect(megabytes(11)).toMatch(/up to 10 MB\. input\.elements\[0\]\.images\[0\] has 11 MB/);
  });

  it('finds the rule for a route', () => {
    const pika = route('pika', 'kling/kling-4.0', 'reference-to-video');
    const element = { path: 'elements[0].images[0]', type: 'image', mediaType: 'image/webp' };
    expect(
      inputMediaIssue(pika, 'reference-to-video', [file(element as Partial<MeasuredInput>)]),
    ).toMatchObject({ path: 'elements[0].images[0]' });
    expect(inputMediaIssue(pika, 'text-to-video', [])).toBeNull();
  });
});
