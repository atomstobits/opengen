import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  atlasCloudSeedanceTokenRateNano,
  catalog,
  planGeneration,
  type ManagedQuoteOptions,
} from '@media-router/catalog';
import type { GenerationArguments, Operation } from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import {
  customerTariffFloorMicros,
  listedPriceFallbackQuote,
} from '../packages/engine/src/opaque-tariff.js';

/**
 * The expected prices are the answers of Atlas Cloud's price calculator
 * (`POST /api/v1/model/calculate`) on 28 December 2026, in micro-dollars. Its price page shows only
 * one starting price per model, and leaves out what the options cost.
 */
const image = { type: 'image' as const, asset: { url: 'https://media.example.com/a.png' } };
const images = (count: number) => Array.from({ length: count }, () => image);

function request(
  modelId: string,
  operation: Operation,
  input: Partial<GenerationArguments>,
  deploymentId = 'atlascloud-undisclosed',
) {
  const routeId = `${deploymentId}/${modelId.replace('/', '-')}`;
  const route = catalog.routes.find(({ id }) => id === routeId)!;
  const parsed = parseGenerationRequest({
    modelId,
    operation,
    routeId,
    billing: 'managed',
    input: { prompt: 'A red apple on a wooden table', ...input },
  });
  return { route, parsed };
}

function priceOf(
  modelId: string,
  operation: Operation,
  input: Partial<GenerationArguments>,
  inputMedia?: ManagedQuoteOptions['inputMedia'],
  deploymentId?: string,
) {
  const { route, parsed } = request(modelId, operation, input, deploymentId);
  const plan = planGeneration(parsed, { executableRouteIds: [route.id], inputMedia });
  return {
    estimate: plan.candidates.find(({ routeId }) => routeId === route.id)!.estimatedCostMicros!,
    hold: plan.reservationMicros!,
  };
}

describe('Seedream 5.5 on Atlas Cloud', () => {
  it.each([
    ['1K', 0, 14_000],
    ['1.5K', 0, 14_000],
    ['2K', 0, 24_500],
    ['1K', 1, 19_600],
    ['1K', 2, 25_200],
    ['1K', 10, 70_000],
    ['1.5K', 1, 19_600],
    ['1.5K', 3, 30_800],
    ['2K', 1, 30_100],
    ['2K', 2, 35_700],
    ['2K', 10, 80_500],
  ])('costs what the calculator says at %s with %i reference images', (resolution, refs, price) => {
    const input = { resolution, ...(refs ? { references: images(refs) } : {}) };
    expect(priceOf('bytedance/seedream-5.5', refs ? 'image-edit' : 'text-to-image', input)).toEqual(
      { estimate: price, hold: price },
    );
  });

  it('prices an exact size by its resolution', () => {
    const at = (width: number, height: number) =>
      priceOf('bytedance/seedream-5.5', 'text-to-image', { size: { width, height } }).estimate;
    expect(at(1568, 672)).toBe(14_000);
    expect(at(1792, 1344)).toBe(14_000);
    expect(at(3136, 1344)).toBe(24_500);
  });
});

describe('FLUX 3 on Atlas Cloud', () => {
  it('has the same price for an edit in the guide', () => {
    const { route } = request('bfl/flux-3-video', 'video-edit', {
      sourceVideo: { url: 'https://media.example.com/a.mp4' },
    });
    const rate = route.rates.find(({ operation }) => operation === 'video-edit')!;
    const guide = readFileSync(
      new URL('../packages/docs/content/guides/video-edit.md', import.meta.url),
      'utf8',
    );
    expect(guide).toContain(`\`$${rate.usdMicros / 1_000_000}/s\` (Atlas Cloud)`);
  });

  it('bills an edit at $0.033 per second of the source video', () => {
    const input = { sourceVideo: { url: 'https://media.example.com/a.mp4' } };
    const inputMedia = { sourceVideoDurationSeconds: 5 };
    // The hold covers one second more, because a file can be a little longer than it says.
    expect(priceOf('bfl/flux-3-video', 'video-edit', input, inputMedia).hold).toBe(6 * 33_000);
    const { route, parsed } = request('bfl/flux-3-video', 'video-edit', input);
    const deployment = catalog.deployments.find(({ id }) => id === route.deploymentId)!;
    expect(listedPriceFallbackQuote(route, parsed, deployment, { inputMedia })?.amountMicros).toBe(
      5 * 33_000,
    );
  });

  it.each([
    ['text-to-video', '720p', 935_000],
    ['text-to-video', '1080p', 1_595_000],
    ['video-extend', '720p', 2_255_000],
    ['video-extend', '1080p', 2_915_000],
  ] as const)('still costs the same for 5 seconds of %s at %s', (operation, resolution, price) => {
    const sourceVideo = { url: 'https://media.example.com/a.mp4' };
    expect(
      priceOf('bfl/flux-3-video', operation, {
        resolution,
        duration: 5,
        ...(operation === 'video-extend' ? { sourceVideo } : {}),
      }).estimate,
    ).toBe(price);
  });

  it.each([
    ['768sq', 22_550],
    ['1K', 27_500],
    ['2K', 111_100],
    ['4K', 441_100],
  ])('still costs the same for an image at %s', (resolution, price) => {
    expect(priceOf('bfl/flux-3-image', 'text-to-image', { resolution }).estimate).toBe(price);
    expect(
      priceOf('bfl/flux-3-image', 'image-edit', { resolution, references: images(2) }).estimate,
    ).toBe(price);
  });
});

describe('Nano Banana 3 on Atlas Cloud', () => {
  const sentence = 'A red apple on a wooden table. ';
  it.each<[string, Operation, Partial<GenerationArguments>, number]>([
    ['1K', 'text-to-image', { resolution: '1K' }, 36_758],
    ['8K', 'text-to-image', { resolution: '8K' }, 266_258],
    ['little thinking', 'text-to-image', { resolution: '1K', thinkingLevel: 'minimal' }, 31_133],
    ['medium thinking', 'text-to-image', { resolution: '1K', thinkingLevel: 'medium' }, 36_758],
    ['much thinking', 'text-to-image', { resolution: '1K', thinkingLevel: 'high' }, 42_383],
    ['much thinking at 4K', 'text-to-image', { resolution: '4K', thinkingLevel: 'high' }, 101_633],
    ['web search', 'text-to-image', { resolution: '1K', grounding: true }, 47_258],
    ['14 images', 'image-edit', { resolution: '1K', references: images(14) }, 54_398],
    [
      'an image and a mask',
      'image-edit',
      { resolution: '1K', references: images(1), mask: { url: 'https://media.example.com/m.png' } },
      39_278,
    ],
    [
      'a document and two images at 4K',
      'image-edit',
      {
        resolution: '4K',
        references: [
          { type: 'document', asset: { url: 'https://media.example.com/a.pdf' } },
          ...images(2),
        ],
      },
      111_128,
    ],
    [
      '3,100 characters',
      'text-to-image',
      { resolution: '1K', prompt: sentence.repeat(100) },
      37_651,
    ],
    [
      '9,300 characters',
      'text-to-image',
      { resolution: '1K', prompt: sentence.repeat(300) },
      39_451,
    ],
  ])('estimates %s closely and holds enough', (_, operation, input, price) => {
    const { estimate, hold } = priceOf('google/nano-banana-3', operation, input);
    expect(Math.abs(estimate - price)).toBeLessThan(price * 0.01);
    expect(hold).toBeGreaterThanOrEqual(price);
  });

  it.each([
    ['2K', 38_760],
    ['4K', 86_010],
    ['8K', 256_260],
  ])('still costs the same for an upscale to %s', (resolution, price) => {
    const input = { resolution, references: images(1), prompt: undefined };
    expect(priceOf('google/nano-banana-3', 'image-upscale', input)).toEqual({
      estimate: price,
      hold: price,
    });
  });
});

describe('what a customer pays for a finished job', () => {
  // A customer pays at least our list price. So a list price that is too high costs them money.
  it.each<[string, string, Operation, Partial<GenerationArguments>, number]>([
    ['Seedream 5.5 at 1K', 'bytedance/seedream-5.5', 'text-to-image', { resolution: '1K' }, 14_000],
    [
      'Seedream 5.5 at 1.5K',
      'bytedance/seedream-5.5',
      'text-to-image',
      { resolution: '1.5K' },
      14_000,
    ],
    [
      'Nano Banana 3 with little thinking',
      'google/nano-banana-3',
      'text-to-image',
      { resolution: '1K', thinkingLevel: 'minimal' },
      31_133,
    ],
    [
      'Nano Banana 3 with much thinking',
      'google/nano-banana-3',
      'text-to-image',
      { resolution: '1K', thinkingLevel: 'high' },
      42_383,
    ],
  ])('is what Atlas Cloud reports for %s', (_, modelId, operation, input, price) => {
    const { route, parsed } = request(modelId, operation, input);
    expect(
      customerTariffFloorMicros(route, parsed, price, { succeeded: true }).billedCostMicros,
    ).toBe(price);
  });

  it.each(['minimal', 'medium', 'high'] as const)(
    'is our estimate when Atlas Cloud reports no price for Nano Banana 3 with %s thinking',
    (thinkingLevel) => {
      const input = { resolution: '1K', thinkingLevel };
      const { route, parsed } = request('google/nano-banana-3', 'text-to-image', input);
      const deployment = catalog.deployments.find(({ id }) => id === route.deploymentId);
      expect(listedPriceFallbackQuote(route, parsed, deployment)?.amountMicros).toBe(
        priceOf('google/nano-banana-3', 'text-to-image', input).estimate,
      );
    },
  );
});

const developer = 'atlascloud-developer-undisclosed';
const clip = { type: 'video' as const, asset: { url: 'https://media.example.com/a.mp4' } };
const frame = image.asset;
const sourceVideo = clip.asset;

/** What a finished job costs when Atlas Cloud reports no price for it. */
function chargeOf(
  modelId: string,
  operation: Operation,
  input: Partial<GenerationArguments>,
  inputMedia?: ManagedQuoteOptions['inputMedia'],
  deploymentId?: string,
) {
  const { route, parsed } = request(modelId, operation, input, deploymentId);
  const deployment = catalog.deployments.find(({ id }) => id === route.deploymentId)!;
  return listedPriceFallbackQuote(route, parsed, deployment, { inputMedia })?.amountMicros;
}

describe('Kling 4.0 on Atlas Cloud', () => {
  it.each([
    ['kling/kling-4.0', '720p', 710_268],
    ['kling/kling-4.0', '1080p', 1_063_140],
    ['kling/kling-4.0', '4K', 2_483_676],
    ['kling/kling-4.0-flash', '720p', 514_332],
  ])('%s costs as much with reference images as from text at %s', (modelId, resolution, price) => {
    const input = { resolution, duration: 6 };
    const expected = { estimate: price, hold: price };
    expect(priceOf(modelId, 'text-to-video', input)).toEqual(expected);
    const references = images(3);
    expect(priceOf(modelId, 'reference-to-video', { ...input, references })).toEqual(expected);
  });

  // Half the rate for every second of input and output, and never less than the output alone.
  it.each([
    ['kling/kling-4.0', '720p', 4.5, 3, 531_570],
    ['kling/kling-4.0', '720p', 4.5, 7, 992_264],
    ['kling/kling-4.0', '720p', 4.5, 20, 2_835_040],
    ['kling/kling-4.0', '1080p', 4.5, 12, 2_551_536],
    ['kling/kling-4.0', '4K', 4.5, 4, 2_108_561],
    ['kling/kling-4.0', '4K', 4.5, 20, 9_922_640],
    ['kling/kling-4.0-flash', '720p', 4.5, 3, 428_610],
    ['kling/kling-4.0-flash', '720p', 4.5, 20, 2_285_920],
  ])(
    'holds enough for %s at %s with a clip of %d s and an output of %i s',
    (modelId, resolution, seconds, duration, price) => {
      const { hold } = priceOf(
        modelId,
        'reference-to-video',
        { resolution, duration, references: [clip] },
        { referenceVideoDurationsSeconds: [seconds] },
      );
      expect(hold).toBeGreaterThanOrEqual(price);
      expect(hold).toBeLessThan(price * 1.25);
    },
  );

  it('bills an edit by the length of the source video', () => {
    const media = { sourceVideoDurationSeconds: 5, deliveredOutputDurationSeconds: 5 };
    const charge = (modelId: string, resolution: string) =>
      chargeOf(modelId, 'video-edit', { resolution, sourceVideo }, media);
    expect(charge('kling/kling-4.0', '720p')).toBe(5 * 141_752);
    expect(charge('kling/kling-4.0', '1080p')).toBe(5 * 212_628);
    expect(charge('kling/kling-4.0', '4K')).toBe(5 * 496_132);
    expect(charge('kling/kling-4.0-flash', '720p')).toBe(5 * 114_296);
  });

  it('names no discount, because the page works it out from the prices', () => {
    for (const model of ['kling-kling-4.0', 'kling-kling-4.0-flash']) {
      const route = catalog.routes.find(({ id }) => id === `atlascloud-undisclosed/${model}`)!;
      expect(route.publishedPricing!.summary).not.toMatch(/%/);
      expect(route.pricingSource.note).not.toMatch(/%/);
    }
  });
});

describe('MiniMax H3 Max on Atlas Cloud', () => {
  it.each([
    ['480p', 1, 285_000],
    ['480p', 2, 285_000],
    ['480p', 3, 355_300],
    ['480p', 7, 636_500],
    ['768p', 2, 456_000],
    ['768p', 4, 596_600],
  ])('includes two reference images at %s, and costs more with %i', (resolution, count, price) => {
    const input = { resolution, duration: 6, references: images(count) };
    expect(priceOf('minimax/h3-max', 'reference-to-video', input)).toEqual({
      estimate: price,
      hold: price,
    });
  });

  it.each([
    ['480p', 6 * 47_500 + 5 * 52_535],
    ['768p', 6 * 76_000 + 5 * 135_850],
  ])('has a rate of its own for a reference video at %s', (resolution, price) => {
    const input = { resolution, duration: 6, references: [clip] };
    const media = { referenceVideoDurationsSeconds: [5] };
    expect(chargeOf('minimax/h3-max', 'reference-to-video', input, media)).toBe(price);
  });
});

describe('HappyWan Prime on Atlas Cloud', () => {
  // One second of input video costs 60% of one second of output.
  it.each([
    ['reference-to-video', '480p', 5.366667, 531_012, 38_760],
    ['reference-to-video', '1080p', 5.366667, 2_186_520, 159_600],
    ['video-extend', '720p', 5.366667, 1_093_260, 79_800],
    ['video-edit', '480p', 4.5, 465_120, 103_360],
  ] as const)(
    'charges less for the input video: %s at %s with a clip of %d s',
    (operation, resolution, seconds, price, inputSecond) => {
      const url = 'https://media.example.com/clip.mp4';
      const isReference = operation === 'reference-to-video';
      const input = {
        resolution,
        ...(operation === 'video-edit' ? {} : { duration: 5 }),
        ...(isReference
          ? { references: [{ type: 'video' as const, asset: { url } }] }
          : { sourceVideo: { url } }),
      };
      const media = isReference
        ? { referenceVideoDurationsSeconds: [seconds] }
        : { sourceVideoDurationSeconds: seconds };
      const { hold } = priceOf('alibaba/happy-wan-prime', operation, input, media);
      const charge = chargeOf('alibaba/happy-wan-prime', operation, input, media)!;
      // We round a clip up to whole seconds, and hold one second more.
      expect(charge).toBeGreaterThanOrEqual(price);
      expect(charge).toBeLessThanOrEqual(price + inputSecond);
      expect(hold).toBe(charge + inputSecond);
    },
  );
});

describe('Grok Imagine Video 1.5 on Atlas Cloud', () => {
  it.each([
    ['xai/grok-imagine-video-1.5', undefined, '480p', 627_000],
    ['xai/grok-imagine-video-1.5', undefined, '1080p', 1_936_000],
    ['xai/grok-imagine-video-1.5', developer, '720p', 346_500],
    ['xai/grok-imagine-video-1.5-lite', undefined, '720p', 242_000],
    ['xai/grok-imagine-video-1.5-lite', developer, '480p', 52_500],
  ])('charges %s (%s) for the first frame at %s', (modelId, deploymentId, resolution, price) => {
    const input = { resolution, duration: 7, firstFrame: frame };
    expect(priceOf(modelId, 'image-to-video', input, undefined, deploymentId)).toEqual({
      estimate: price,
      hold: price,
    });
    expect(chargeOf(modelId, 'image-to-video', input, undefined, deploymentId)).toBe(price);
  });

  it.each([
    [undefined, 1, 1_089_000],
    [undefined, 7, 1_155_000],
    [developer, 1, 346_500],
    [developer, 7, 367_500],
  ])('charges for every reference image (%s, %i)', (deploymentId, count, price) => {
    const input = { resolution: '720p', duration: 7, references: images(count) };
    expect(
      priceOf('xai/grok-imagine-video-1.5', 'reference-to-video', input, undefined, deploymentId),
    ).toEqual({ estimate: price, hold: price });
  });
});

describe('Gemini Omni Flash on Atlas Cloud', () => {
  it('charges for the frames on 1.2 only', () => {
    const at = (modelId: string, input: Partial<GenerationArguments>) =>
      priceOf(modelId, 'image-to-video', { resolution: '720p', duration: 7, ...input }).hold;
    const both = { firstFrame: frame, lastFrame: frame };
    // Our rates per second are rounded, so a sum can be a few micro-dollars off.
    expect(
      Math.abs(at('google/gemini-omni-1.2-flash', { firstFrame: frame }) - 418_790),
    ).toBeLessThan(5);
    expect(Math.abs(at('google/gemini-omni-1.2-flash', both) - 420_134)).toBeLessThan(5);
    expect(at('google/gemini-omni-1.1-flash', { firstFrame: frame })).toBe(693_000);
    expect(at('google/gemini-omni-1.1-flash', both)).toBe(693_000);
  });

  it.each([
    ['google/gemini-omni-1.2-flash', 7 * 59_635 + 5 * 6_960],
    ['google/gemini-omni-1.1-flash', 7 * 99_000 + 5 * 7_830],
  ])('charges %s for each second of the video it extends', (modelId, price) => {
    const input = { resolution: '720p', duration: 7, sourceVideo };
    const media = { sourceVideoDurationSeconds: 5 };
    expect(chargeOf(modelId, 'video-extend', input, media)).toBe(price);
  });

  it.each([
    ['google/gemini-omni-1.2-flash', 5 * (87_437 + 6_960)],
    ['google/gemini-omni-1.1-flash', 5 * (144_000 + 7_830)],
  ])('charges %s for each second of the video it edits', (modelId, price) => {
    const media = {
      sourceVideoDurationSeconds: 5,
      sourceVideoDimensions: { width: 1920, height: 1080 },
    };
    expect(chargeOf(modelId, 'video-edit', { sourceVideo }, media)).toBe(price);
  });
});

describe('Images on Atlas Cloud', () => {
  it.each([
    ['kling/kling-image-4.0', undefined, 4, { resolution: '4K' }, 346_500],
    ['xai/grok-imagine-image-2.0', undefined, 3, { resolution: '2K', quality: 'medium' }, 297_000],
    ['xai/grok-imagine-image-2.0', developer, 3, { resolution: '2K', quality: 'medium' }, 94_500],
  ] as const)(
    'charges %s (%s) once for the reference images of %i outputs',
    (modelId, deploymentId, count, options, price) => {
      const input = { ...options, count, references: images(3) };
      expect(priceOf(modelId, 'image-edit', input, undefined, deploymentId)).toEqual({
        estimate: price,
        hold: price,
      });
    },
  );

  it.each([
    [1024, 1024, 1, 43_000],
    [1440, 1440, 1, 43_000],
    [1024, 1024, 3, 49_000],
  ])(
    'has one price for a Qwen edit of any size (%i×%i, %i images)',
    (width, height, count, price) => {
      const input = { size: { width, height }, references: images(count) };
      expect(priceOf('alibaba/qwen-image-3.0-pro', 'image-edit', input).hold).toBe(price);
    },
  );

  it.each([
    [1100, 1100, 40_000],
    [1920, 1080, 40_000],
    [2048, 1024, 40_000],
    [1536, 1536, 75_000],
    [2048, 2048, 75_000],
  ])('prices a Qwen image of %i×%i', (width, height, price) => {
    const input = { size: { width, height } };
    expect(priceOf('alibaba/qwen-image-3.0-pro', 'text-to-image', input).hold).toBe(price);
  });
});

describe('GPT Image 2 on Atlas Cloud', () => {
  // The calculator adds $0.005 for a prompt of 1,000 tokens.
  it.each([
    [undefined, 1024, 210_720],
    [undefined, 2048, 428_160],
    [developer, 1024, 105_360],
    [developer, 2048, 214_080],
  ])('holds enough for high quality (%s, %i px)', (deploymentId, side, image) => {
    const { estimate, hold } = priceOf(
      'openai/gpt-image-2',
      'text-to-image',
      { size: { width: side, height: side }, quality: 'high' },
      undefined,
      deploymentId,
    );
    expect(estimate).toBeGreaterThanOrEqual(image);
    expect(estimate).toBeLessThan(image + 100);
    expect(hold).toBeGreaterThan(image);
  });
});

describe('Seedance on Atlas Cloud', () => {
  it.each([
    ['bytedance/seedance-2.0', 'atlascloud-undisclosed', '720p', 8_400n, 5_160n],
    ['bytedance/seedance-2.0', 'atlascloud-undisclosed', '1080p', 9_240n, 5_676n],
    ['bytedance/seedance-2.0', 'atlascloud-undisclosed', '4k', 4_800n, 2_949n],
    ['bytedance/seedance-2.0', 'atlascloud-us', '720p', 12_600n, 7_740n],
    ['bytedance/seedance-2.0', 'atlascloud-us', '1080p', 13_860n, 8_514n],
    ['bytedance/seedance-2.0', 'atlascloud-us', '4k', 7_033n, 4_320n],
    ['bytedance/seedance-2.5', 'atlascloud-undisclosed', '720p', 13_041n, 7_800n],
    ['bytedance/seedance-2.5', 'atlascloud-undisclosed', '1080p', 14_345n, 8_580n],
    ['bytedance/seedance-2.5', 'atlascloud-us', '720p', 19_260n, 11_520n],
    ['bytedance/seedance-2.5', 'atlascloud-us', '1080p', 21_186n, 12_672n],
  ] as const)(
    'has the rates per token of %s (%s) at %s',
    (modelId, deployment, tier, none, video) => {
      expect(atlasCloudSeedanceTokenRateNano(modelId, deployment, tier, false)).toBe(none);
      expect(atlasCloudSeedanceTokenRateNano(modelId, deployment, tier, true)).toBe(video);
    },
  );

  // 2.5 counts at least two seconds of input for every three seconds of output.
  it.each([
    ['bytedance/seedance-2.5', 'atlascloud-undisclosed', '480p', 11, 1_426_948],
    ['bytedance/seedance-2.5', 'atlascloud-undisclosed', '480p', 25, 3_150_537],
    ['bytedance/seedance-2.5', 'atlascloud-undisclosed', '1080p', 10, 7_106_170],
    ['bytedance/seedance-2.5', 'atlascloud-us', '480p', 25, 4_653_101],
    ['bytedance/seedance-2.5-flash', 'atlascloud-undisclosed', '480p', 25, 1_945_255],
    ['bytedance/seedance-2.0', 'atlascloud-undisclosed', '1080p', 15, 5_390_639],
    ['bytedance/seedance-2.0', 'atlascloud-us', '4K', 15, 16_411_262],
  ])(
    'holds enough for %s (%s) at %s with a clip of 4.5 s and an output of %i s',
    (modelId, deploymentId, resolution, duration, price) => {
      const { estimate, hold } = priceOf(
        modelId,
        'reference-to-video',
        { resolution, duration, references: [clip] },
        { referenceVideoDurationsSeconds: [4.5] },
        deploymentId,
      );
      expect(hold).toBeGreaterThanOrEqual(price);
      expect(hold).toBeLessThan(price * 1.15);
      expect(Math.abs(estimate - price)).toBeLessThan(price * 0.06);
    },
  );
});
