import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { boundedManagedRouteQuote, catalog, planGeneration } from '@media-router/catalog';
import type { GenerateInput, GenerationArguments, Route } from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import { createEngine } from '@media-router/engine';
import type { MeasuredInput } from '../packages/engine/src/input-media-rules.js';
import { listedPriceFallbackQuote } from '../packages/engine/src/opaque-tariff.js';
import { createDefaultAdapters } from '../packages/engine/src/providers.js';
import { isolatedEngineDatabase, workUntilJob } from './helpers/isolated-engine.js';
import {
  pngFixture,
  privateReadyInputFixture,
  privateStorageFixture,
} from './helpers/private-storage.js';

type Input = Partial<GenerationArguments>;
type Sides = { width: number; height: number };
const prompt = 'Warm lantern light.';
const url = { url: 'https://assets.example/a.png' };
const image = { type: 'image', asset: url } as const;

const env = {
  ATLASCLOUD_API_KEY: 'test',
  REPLICATE_API_TOKEN: 'test',
  RUNWAYML_API_SECRET: 'test',
  ...Object.fromEntries(
    catalog.deployments
      .filter(({ providerId }) => providerId === 'alibaba')
      .flatMap(({ endpointRegion }) => {
        const name = `ALIBABA_${endpointRegion.replaceAll('-', '_').toUpperCase()}`;
        return [
          [`${name}_API_KEY`, 'test'],
          [`${name}_ENDPOINT`, `https://ws.${endpointRegion}.maas.aliyuncs.com/api/v1`],
        ];
      }),
  ),
};

/** Replicate wants one before it sends anything. */
const storeOutput = async () => {
  throw new Error('No output is stored here.');
};

const request = (route: Route, operation: GenerateInput['operation'], input: Input) =>
  parseGenerationRequest({
    modelId: route.modelId,
    routeId: route.id,
    operation,
    billing: 'managed',
    input,
  });

/** What the route sends to the supplier. */
async function sent(route: Route, input: GenerateInput, picture?: Sides) {
  let body: unknown;
  const adapters = createDefaultAdapters({
    env,
    storeOutput,
    resolve: async () => ['93.184.216.34'],
    fetch: async (_url, init) => {
      body = JSON.parse(String(init?.body));
      return Response.json({
        id: 'task',
        data: { id: 'task' },
        output: { task_id: 'task', task_status: 'PENDING' },
      });
    },
  });
  const measured = { type: 'image', mediaType: 'image/png', byteLength: 1_000, ...picture };
  await adapters
    .find(({ id }) => id === route.adapter)!
    .submit({
      jobId: '00000000-0000-4000-8000-000000000001',
      route,
      deployment: catalog.deployments.find(({ id }) => id === route.deploymentId)!,
      input,
      ...(picture
        ? { measuredInputs: [{ ...measured, path: 'references[0].asset' } as MeasuredInput] }
        : {}),
    });
  return JSON.stringify(body);
}

/** The price shown, the hold and the charge. */
function money(route: Route, input: GenerateInput, picture?: Sides) {
  const inputMedia = picture ? { referenceImageDimensions: [picture] } : undefined;
  const plan = planGeneration(input, { executableRouteIds: [route.id], inputMedia });
  const deployment = catalog.deployments.find(({ id }) => id === route.deploymentId)!;
  return {
    shown: plan.candidates.find(({ routeId }) => routeId === route.id)!.estimatedCostMicros,
    hold: plan.reservationMicros,
    charge: listedPriceFallbackQuote(route, input, deployment, { inputMedia })?.amountMicros,
  };
}

const flare = catalog.routes.find(
  ({ id }) => id === 'runway-undisclosed/openai-gpt-image-2.5-flare',
)!;
const wide = { width: 1920, height: 1088 };
const tall = { width: 1000, height: 1500 };
const square = { width: 800, height: 800 };

describe('A picture that sets the shape also sets the price', () => {
  it.each<[string, GenerateInput['operation'], Input, Sides | undefined, number]>([
    // Runway's price page: 2K high is 16 credits for 1:1, 11 for 4:5, 8 for 2:3, 6 for 16:9 and 5 for 21:9,
    // plus 1 for the reference.
    ['a wide picture', 'image-edit', {}, wide, 7],
    ['a tall picture', 'image-edit', {}, tall, 9],
    ['a picture of 4:5', 'image-edit', {}, { width: 800, height: 1000 }, 12],
    ['a picture of 21:9', 'image-edit', {}, { width: 2100, height: 900 }, 6],
    ['a square picture', 'image-edit', {}, square, 17],
    ['a picture that is not measured', 'image-edit', {}, undefined, 17],
    ['several outputs', 'image-edit', { count: 3 }, wide, 21],
    ['a named ratio', 'image-edit', { aspectRatio: '16:9' }, square, 7],
    ['text alone', 'text-to-image', {}, undefined, 16],
  ])('Runway GPT Image 2.5 with %s', (_name, operation, input, picture, credits) => {
    const references = operation === 'image-edit' ? { references: [image] } : {};
    const args = { prompt, resolution: '2K', quality: 'high', ...references, ...input } as Input;
    const micros = credits * 10_000;
    expect(money(flare, request(flare, operation, args), picture)).toEqual({
      shown: micros,
      hold: micros,
      charge: micros,
    });
  });

  // OpenGen does not offer these for the model yet. Runway charges "auto" as a square in 4K.
  it.each([
    ['auto', 'auto', 20],
    ['source', 'auto', 20],
    ['21:9', '2912:1248', 6],
  ])('Runway GPT Image 2.5 with %s set', async (aspectRatio, ratio, credits) => {
    const args = { prompt, resolution: '2K', quality: 'high', references: [image] } as Input;
    const input = request(flare, 'image-edit', args);
    input.input.aspectRatio = aspectRatio;
    expect(JSON.parse(await sent(flare, input, wide))).toMatchObject({ ratio });
    const inputMedia = { referenceImageDimensions: [wide] };
    expect(boundedManagedRouteQuote(flare, input, { inputMedia })).toMatchObject({
      estimatedCostMicros: credits * 10_000,
    });
  });

  const following = catalog.routes.filter(
    ({ adapter, modelId, status }) =>
      status !== 'retired' &&
      {
        atlascloud: /seedream/,
        alibaba: /qwen.*image/,
        replicate: /gpt-image-2/,
        runway: /gpt-image-2|nano-banana-2\.1|seedance-2/,
      }[adapter as string]?.test(modelId),
  );
  const ratios =
    '1:1 4:5 5:4 3:4 4:3 2:3 3:2 9:16 16:9 21:9 1:4 4:1 1:8 8:1 1:2 2:1 source auto'.split(' ');
  const pictures = [
    [1000, 1000],
    [1100, 1000],
    [4, 5],
    [1600, 1200],
    [1000, 1500],
    [1920, 1088],
    [2100, 900],
    [1, 3],
    [8000, 1000],
  ].map(([width, height]) => ({ width: width!, height: height! }));

  it.each(following.map((route) => [route.id, route] as const))(
    '%s costs what the same request costs with its shape named',
    async (_id, route) => {
      const video = route.modelId.startsWith('bytedance/seedance-2');
      const operation = video ? 'image-to-video' : 'image-edit';
      const media: Input = video ? { firstFrame: url, duration: 5 } : { references: [image] };
      const qualities = route.modelId.startsWith('openai/') ? (['low', 'high'] as const) : [];
      let compared = 0;
      for (const resolution of route.resolutions)
        for (const quality of [...qualities, undefined]) {
          const args = { prompt, ...media, ...(quality ? { quality } : {}) } as Input;
          const priced = async (input: Input, picture?: Sides) => {
            const parsed = request(route, operation, { ...args, ...input });
            return { body: await sent(route, parsed, picture), ...money(route, parsed, picture) };
          };
          // GPT Image 2 and 2.5 refuse 4K on Replicate when no ratio is named.
          const unmeasured = await priced({ resolution }).catch(() => null);
          if (!unmeasured) continue;
          const named = await Promise.all(
            ratios.map((aspectRatio) => priced({ resolution, aspectRatio }).catch(() => null)),
          );
          for (const picture of [undefined, ...pictures]) {
            const { body, ...price } = await priced({ resolution }, picture);
            expect(price.shown).toBeGreaterThan(0);
            expect(price.hold).toBeGreaterThanOrEqual(price.charge!);
            expect(unmeasured.shown).toBeGreaterThanOrEqual(price.charge!);
            const size = body
              .match(/"(\d+)[*x](\d+)"/)
              ?.slice(1)
              .map(Number);
            const same = [
              ...named,
              size &&
                (await priced({ size: { width: size[0]!, height: size[1]! } }).catch(() => null)),
            ].filter((twin) => twin?.body === body && twin.shown !== null);
            for (const twin of same) {
              expect({ picture, ...price }).toEqual({
                picture,
                shown: twin!.shown,
                hold: twin!.hold,
                charge: twin!.charge,
              });
              compared += 1;
            }
          }
        }
      expect(compared).toBeGreaterThanOrEqual(pictures.length);
    },
  );
});

const databaseUrl = process.env.TEST_DATABASE_URL;
const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

describe.skipIf(!databaseUrl)('A job is held and charged at the shape that it sends', () => {
  async function setup() {
    const database = await isolatedEngineDatabase(databaseUrl!, 'shape_price');
    closing.push(() => database.close());
    const ratios: unknown[] = [];
    const engine = database.bind(
      createEngine({
        databaseUrl: database.databaseUrl,
        vaultKey: '33'.repeat(32),
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        delivery: { download: async () => pngFixture(8, 8) },
        adapters: createDefaultAdapters({
          env: { REPLICATE_API_TOKEN: 'test', RUNWAYML_API_SECRET: 'test' },
          storeOutput,
          resolve: async () => ['93.184.216.34'],
          fetch: async (target, init) => {
            if (String(target).includes('replicate'))
              return Response.json({ detail: 'Insufficient credit' }, { status: 402 });
            if (init?.method === 'POST')
              ratios.push((JSON.parse(String(init.body)) as { ratio: string }).ratio);
            return Response.json({
              id: 'task',
              status: 'SUCCEEDED',
              output: ['https://runway.example.com/out.png'],
            });
          },
        }),
      }),
    );
    closing.push(() => engine.close());
    await engine.initialize();
    const workspaceId = `shape-${randomUUID()}`;
    await engine.ensureWorkspace(workspaceId, 10_000_000);
    const edit = async (picture: Sides, extra: Partial<GenerateInput> = {}, quality = 'high') => {
      const bytes = pngFixture(picture.width, picture.height);
      const { assetKey } = await privateReadyInputFixture(engine, workspaceId, 'image/png', bytes);
      return {
        modelId: flare.modelId,
        operation: 'image-edit',
        billing: 'managed',
        input: { prompt, quality, references: [{ type: 'image', asset: { assetKey } }] },
        ...extra,
      } as GenerateInput;
    };
    const submit = (input: GenerateInput) =>
      engine.submit({ workspaceId, idempotencyKey: randomUUID(), input });
    const settled = (id: string) =>
      workUntilJob(engine, workspaceId, id, ({ settledMicros }) => settledMicros !== null, 20);
    return { engine, workspaceId, ratios, edit, submit, settled };
  }

  it('holds and charges the price of the first picture', async () => {
    const { engine, ratios, edit, submit, settled } = await setup();
    for (const [picture, ratio, micros] of [
      [wide, '1920:1088', 60_000],
      [tall, '1280:1920', 70_000],
      [square, '1920:1920', 120_000],
    ] as const) {
      const input = await edit(picture, { routeId: flare.id });
      // The estimate reads no file, so it shows the highest price.
      expect(await engine.estimateGeneration(input)).toMatchObject({
        lowestEstimatedCostMicros: 120_000,
        recommendedMaxCostMicros: 120_000,
      });
      const job = await submit(input);
      expect(job.reservedMicros).toBe(micros);
      expect(await settled(job.id)).toMatchObject({ status: 'succeeded', settledMicros: micros });
      expect(ratios.splice(0)).toEqual([ratio]);
    }
  });

  it('holds and charges the same price after a fallback', async () => {
    const { ratios, edit, submit, settled } = await setup();
    // Replicate costs $0.012 and refuses. Runway costs 1 credit for 16:9 and 1 for the reference.
    const input = await edit(wide, { routing: { fallback: true } }, 'low');
    const job = await submit(input);
    expect(job).toMatchObject({
      routeId: 'replicate-undisclosed/openai-gpt-image-2.5-flare',
      reservedMicros: 20_000,
    });
    expect(await settled(job.id)).toMatchObject({ routeId: flare.id, settledMicros: 20_000 });
    expect(ratios).toEqual(['1920:1088']);
  });

  it('returns the difference on a job that an earlier version held at the price of a square', async () => {
    const { engine, workspaceId, ratios, edit, submit, settled } = await setup();
    const job = await submit(await edit(wide, { routeId: flare.id }));
    const more = 120_000 - job.reservedMicros;
    await engine.pool.query('UPDATE mr_jobs SET reserved_micros=120000 WHERE id=$1', [job.id]);
    await engine.pool.query(
      'UPDATE mr_workspaces SET available_micros=available_micros-$2,reserved_micros=reserved_micros+$2 WHERE id=$1',
      [workspaceId, more],
    );
    expect(await settled(job.id)).toMatchObject({ settledMicros: 60_000 });
    expect(ratios).toEqual(['1920:1088']);
    expect(await engine.getBalance(workspaceId)).toMatchObject({
      availableMicros: 9_940_000,
      reservedMicros: 0,
    });
  });
});
