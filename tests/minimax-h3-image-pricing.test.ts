import { describe, expect, it } from 'vitest';
import { catalog, planGeneration } from '@media-router/catalog';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import { auditCatalogPricing } from '../packages/catalog/src/maintenance/pricing-audit.js';

/**
 * Pins MiniMax H3 Image quotes to real charges, so the estimate cannot drift back to a
 * token guess that was never compared with a bill.
 *
 * - Published costs: https://platform.minimax.io/docs/pricing/overview#image, read 2026-12-22.
 * - Settled costs: the two fal samples (2026-12-16) shown on the OpenGen price guides.
 * - Atlas Cloud Developer formula: https://www.atlascloud.ai/models/minimax/h3-image-developer/edit,
 *   read 2026-12-22, at the 50% discount shown on https://www.atlascloud.ai/pricing/models.
 */
const STANDARD = 'minimax/h3-image';
const HIGHSPEED = 'minimax/h3-image-highspeed';
const PROMPT =
  'Product studio photograph of two smoked-glass bottles on a matte gray plinth with folded graphite paper. Exact bottle silhouettes, thin sage reflections and clean neutral shadow, no lettering or labels. Square crop with negative space at top.';

const references = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    type: 'image' as const,
    asset: { url: `https://example.com/reference-${index}.png` },
  }));

function quote(
  routeId: string,
  operation: 'text-to-image' | 'image-edit',
  input: Record<string, unknown>,
) {
  const route = catalog.routes.find((candidate) => candidate.id === routeId)!;
  const plan = planGeneration(
    parseGenerationRequest({
      modelId: route.modelId,
      operation,
      routeId,
      billing: 'managed',
      input: { prompt: PROMPT, aspectRatio: '1:1', ...input },
    }),
    { executableRouteIds: [routeId] },
  );
  return {
    estimate: plan.candidates[0]!.estimatedCostMicros!,
    reservation: plan.reservationMicros!,
  };
}

const tokenRoute = (provider: string, modelId: string) =>
  catalog.routes.find(
    (route) => route.modelId === modelId && route.deploymentId === `${provider}-undisclosed`,
  )!.id;

describe('MiniMax H3 Image token estimates', () => {
  // [model, reference images, output tier, published USD per image, tolerance]
  const published = [
    [STANDARD, 0, '1K', 0.02179, 0.08],
    [STANDARD, 0, '2K', 0.02333, 0.08],
    [STANDARD, 0, '4K', 0.06879, 0.08],
    [STANDARD, 1, '1K', 0.02654, 0.08],
    [STANDARD, 1, '2K', 0.02658, 0.08],
    [STANDARD, 1, '4K', 0.07312, 0.08],
    [STANDARD, 3, '1K', 0.03563, 0.08],
    // MiniMax's own 1K and 2K examples differ by 17% here, for the same tokens per image.
    [STANDARD, 3, '2K', 0.04177, 0.13],
    [STANDARD, 3, '4K', 0.07914, 0.08],
    [HIGHSPEED, 0, '1K', 0.03529, 0.08],
    [HIGHSPEED, 0, '2K', 0.03622, 0.08],
    [HIGHSPEED, 0, '4K', 0.13001, 0.08],
    [HIGHSPEED, 1, '1K', 0.04525, 0.08],
    [HIGHSPEED, 1, '2K', 0.04576, 0.08],
    [HIGHSPEED, 1, '4K', 0.13673, 0.08],
    [HIGHSPEED, 3, '1K', 0.06037, 0.08],
    [HIGHSPEED, 3, '2K', 0.06069, 0.08],
    [HIGHSPEED, 3, '4K', 0.15407, 0.08],
  ] as const;

  for (const provider of ['minimax', 'fal'] as const) {
    it.each(published)(
      `${provider} %s with %i reference(s) at %s stays near the published $%f`,
      (modelId, refs, resolution, usd, tolerance) => {
        const { estimate, reservation } = quote(
          tokenRoute(provider, modelId),
          refs ? 'image-edit' : 'text-to-image',
          { resolution, ...(refs ? { references: references(refs) } : {}) },
        );
        const micros = usd * 1_000_000;
        expect(Math.abs(estimate / micros - 1)).toBeLessThan(tolerance);
        expect(reservation).toBeGreaterThan(micros);
      },
    );
  }

  it.each([
    [STANDARD, 21_205],
    [HIGHSPEED, 36_471],
  ])('stays near the settled fal charge for a 1K %s sample', (modelId, settledMicros) => {
    const { estimate, reservation } = quote(tokenRoute('fal', modelId), 'text-to-image', {
      resolution: '1K',
    });
    expect(Math.abs(estimate / settledMicros - 1)).toBeLessThan(0.08);
    expect(reservation).toBeGreaterThan(settledMicros);
  });

  it('without prompt expansion, stays near the settled charge and still reserves for a 2K render', () => {
    // A settled 1K run billed about 2,048 output tokens, half of what it bills with expansion on.
    const highspeed = quote(tokenRoute('minimax', HIGHSPEED), 'text-to-image', {
      resolution: '1K',
      promptExpansion: false,
    });
    expect(Math.abs(highspeed.estimate / (2_048 * 7.6) - 1)).toBeLessThan(0.08);
    // MiniMax may render on a 2048 x 2048 canvas (4,096 tokens), so the hold must cover it.
    expect(highspeed.reservation).toBeGreaterThan(4_096 * 7.6);

    for (const provider of ['minimax', 'fal']) {
      const standard = quote(tokenRoute(provider, STANDARD), 'text-to-image', {
        resolution: '1K',
        promptExpansion: false,
      });
      expect(standard.reservation).toBeGreaterThan(4_096 * 3.8);
    }
  });

  it.each(['minimax', 'fal', 'atlascloud'])(
    'holds for prompt expansion on every %s edit',
    (name) => {
      // Edits always expand the prompt and no provider offers a switch for it.
      const edit = quote(tokenRoute(name, STANDARD), 'image-edit', {
        resolution: '1K',
        references: references(1),
      });
      expect(edit.reservation - edit.estimate).toBeGreaterThan(10_000 * 2.07);
    },
  );

  it('prices custom sizes by area, like the matching tier', () => {
    const routeId = tokenRoute('minimax', STANDARD);
    const size = (width: number, height: number) =>
      quote(routeId, 'text-to-image', { aspectRatio: undefined, size: { width, height } });
    const tier = (resolution: string) => quote(routeId, 'text-to-image', { resolution });
    expect(size(1024, 1024)).toEqual(tier('1K'));
    expect(size(2048, 2048)).toEqual(tier('2K'));
    expect(size(4096, 4096).estimate).toBe(tier('4K').estimate);
    // 20 MP is 19,532 output tokens.
    expect(size(5000, 4000).reservation).toBeGreaterThan(19_532 * 3.8);
  });

  it('counts input tokens for every output image', () => {
    // MiniMax's edit reference reports exactly twice the text, image and output tokens for n = 2.
    const routeId = tokenRoute('minimax', STANDARD);
    const input = { resolution: '1K', references: references(1) };
    const one = quote(routeId, 'image-edit', input);
    const ten = quote(routeId, 'image-edit', { ...input, count: 10 });
    expect(Math.abs(ten.estimate - one.estimate * 10)).toBeLessThanOrEqual(10);
    expect(ten.reservation).toBeGreaterThan(10 * 26_540);

    // fal expands the prompt once for all images.
    const falId = tokenRoute('fal', STANDARD);
    const falOne = quote(falId, 'text-to-image', { resolution: '1K' });
    const falTen = quote(falId, 'text-to-image', { resolution: '1K', count: 10 });
    expect(falTen.estimate).toBeLessThan(falOne.estimate * 10);
    expect(falTen.reservation).toBeGreaterThan(10 * 21_790);
  });

  it.each([
    [STANDARD, 'atlascloud-developer-undisclosed'],
    [HIGHSPEED, 'atlascloud-undisclosed'],
  ])('ranks the cheapest 1K route for %s by its real cost', (modelId, deploymentId) => {
    const routes = catalog.routes.filter(
      (route) => route.modelId === modelId && route.adapter !== null,
    );
    const plan = planGeneration(
      parseGenerationRequest({
        modelId,
        operation: 'text-to-image',
        billing: 'managed',
        input: { prompt: PROMPT, resolution: '1K', aspectRatio: '1:1' },
      }),
      { executableRouteIds: routes.map((route) => route.id) },
    );
    const cheapest = [...plan.candidates].sort(
      (a, b) => a.estimatedCostMicros! - b.estimatedCostMicros!,
    )[0]!;
    expect(cheapest.routeId).toBe(routes.find((route) => route.deploymentId === deploymentId)!.id);
  });
});

describe('Atlas Cloud MiniMax H3 Image tariffs', () => {
  const developer = 'atlascloud-developer-undisclosed/minimax-h3-image';
  const custom = (width: number, height: number) => ({
    aspectRatio: undefined,
    size: { width, height },
  });

  it.each([
    ['text-to-image', { resolution: '1K' }, 20_000],
    ['text-to-image', { resolution: '2K' }, 20_000],
    ['text-to-image', { resolution: '4K' }, 40_000],
    // Atlas Cloud's own boundary examples: 4.205568 MP bills the lower tier, 5.308416 MP the higher.
    ['text-to-image', custom(3552, 1184), 20_000],
    ['text-to-image', custom(2304, 2304), 40_000],
    ['text-to-image', { resolution: '4K', count: 3 }, 120_000],
    ['image-edit', { resolution: '1K', references: references(1) }, 23_000],
    ['image-edit', { resolution: '2K', references: references(1) }, 23_000],
    ['image-edit', { resolution: '4K', references: references(1) }, 43_000],
    // "auto" is billed as 4K.
    ['image-edit', { resolution: '4K', aspectRatio: 'source', references: references(1) }, 43_000],
    // Each extra reference adds $0.003 to every output image.
    ['image-edit', { resolution: '2K', references: references(3), count: 2 }, 58_000],
  ] as const)('quotes Developer %s %j', (operation, input, micros) => {
    expect(quote(developer, operation, input)).toEqual({ estimate: micros, reservation: micros });
  });

  it('multiplies the whole per-image amount by the number of images', () => {
    const routeId = 'atlascloud-undisclosed/minimax-h3-image';
    const input = { resolution: '2K', references: references(3) };
    const one = quote(routeId, 'image-edit', input);
    const four = quote(routeId, 'image-edit', { ...input, count: 4 });
    expect(Math.abs(four.estimate - one.estimate * 4)).toBeLessThanOrEqual(4);
    expect(four.reservation).toBeGreaterThanOrEqual(four.estimate);
  });

  // The live list shows one Developer row per endpoint: the 1K price for text-to-image and the 4K
  // price ("auto") for edits. The audit must accept both and still report a change in either.
  it.each([
    ['0.020000', '0.043000', []],
    ['0.022000', '0.043000', ['text-to-image']],
    ['0.020000', '0.046000', ['image-edit']],
  ])('audits a Developer list of %s and %s', async (textToImage, edit, drifted) => {
    const row = (price: string) => [
      { row_id: 'standard', model_label: 'Standard', billing_unit: '/pic', our_price: price },
    ];
    const payload = JSON.stringify({
      models: [
        { id: 'minimax/h3-image-developer/text-to-image', price_rows: row(textToImage) },
        { id: 'minimax/h3-image-developer/edit', price_rows: row(edit) },
      ],
    });
    const audit = await auditCatalogPricing({
      catalog: { ...catalog, routes: catalog.routes.filter((route) => route.id === developer) },
      providers: ['atlascloud'],
      fetchImpl: async () =>
        new Response(`<script>self.__next_f.push([1,${JSON.stringify(payload)}])</script>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    });
    expect(audit.summary.errorRoutes).toBe(0);
    expect([...new Set(audit.findings.map((finding) => finding.operation))]).toEqual(drifted);
  });
});
