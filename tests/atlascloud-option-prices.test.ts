import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catalog, planGeneration, type ManagedQuoteOptions } from '@media-router/catalog';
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

function request(modelId: string, operation: Operation, input: Partial<GenerationArguments>) {
  const routeId = `atlascloud-undisclosed/${modelId.replace('/', '-')}`;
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
) {
  const { route, parsed } = request(modelId, operation, input);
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
