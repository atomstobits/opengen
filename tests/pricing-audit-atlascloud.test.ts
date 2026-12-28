import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { Route } from '@media-router/contracts';
import { atlasCloudStartingPrices } from '../packages/catalog/src/maintenance/atlascloud-starting-prices.js';
import {
  auditCatalogPricing,
  formatPricingAuditMarkdown,
} from '../packages/catalog/src/maintenance/pricing-audit.js';

const { models } = JSON.parse(
  readFileSync(
    new URL('./fixtures/pricing-audit/atlascloud-starting-prices.json', import.meta.url),
    'utf8',
  ),
) as { models: Array<{ id: string; discount: string }> };

const findRoute = (id: string) => catalog.routes.find((route) => route.id === id)!;
const seedance = findRoute('atlascloud-undisclosed/bytedance-seedance-2.0');
const speech = findRoute('atlascloud-undisclosed/xai-grok-tts');
const endpointsOf = (route: Route) =>
  route.upstreamEndpoints ? Object.values(route.upstreamEndpoints) : [route.upstreamModelId];

const audit = (routes: Route[], page: unknown = models) =>
  auditCatalogPricing({
    catalog: { ...catalog, routes },
    fetchImpl: async () => new Response(JSON.stringify(page), { status: 200 }),
  });
/** The page with some text replaced, in the entries of one model only. */
const pageWith = (model: string, from: string, to: string) =>
  models.map((entry) => {
    if (!entry.id.startsWith(model)) return entry;
    const text = JSON.stringify(entry);
    expect(text).toContain(from);
    return JSON.parse(text.replaceAll(from, to)) as typeof entry;
  });

describe('Atlas Cloud prices in the daily price check', () => {
  it('accepts a starting price that has not changed, but does not call the route verified', async () => {
    const report = await audit([seedance]);
    expect(report.findings).toEqual([]);
    expect(report.routes[0]).toMatchObject({
      status: 'unchanged',
      pricesConfirmedOn: '2026-12-28',
    });
    expect(report.summary).toMatchObject({ verifiedRoutes: 0, unchangedRoutes: 1, errorRoutes: 0 });
  });

  it('reports a changed discount once for the route, with both values', async () => {
    const page = pageWith('bytedance/seedance-2.0/', '"discount":"0.75"', '"discount":"0.8"');
    const report = await audit([seedance], page);
    expect(report.summary).toMatchObject({ driftedRoutes: 1, unchangedRoutes: 0, errorRoutes: 0 });
    expect(report.findings).toEqual([
      expect.objectContaining({
        kind: 'rate-drift',
        severity: 'drift',
        tier: 'starting price',
        catalogValue: '$0.084/s, list $0.112, 25% off',
        liveValue: '$0.084/s, list $0.112, 20% off',
        message: expect.stringContaining('bytedance/seedance-2.0/reference-to-video'),
      }),
    ]);
  });

  it('reports a changed starting price of one endpoint', async () => {
    const page = pageWith('bytedance/seedance-2.0/image-to-video', '"0.084"', '"0.091"');
    const { findings } = await audit([seedance], page);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'drift',
      liveValue: '$0.091/s, list $0.112, 25% off',
    });
    expect(findings[0]!.message).toContain('bytedance/seedance-2.0/image-to-video');
    expect(findings[0]!.message).not.toContain('text-to-video');
  });

  it('still fails when a detailed price on the page contradicts the catalog', async () => {
    // One price per image where OpenGen has a price per second.
    const page = models.map((entry) =>
      entry.id === 'minimax/h3-max/text-to-video'
        ? { ...entry, pricing: { resolutions: [{ resolution: '480p', image: '0.048' }] } }
        : entry,
    );
    const report = await audit([findRoute('atlascloud-undisclosed/minimax-h3-max')], page);
    expect(report.summary).toMatchObject({ errorRoutes: 1, unchangedRoutes: 0 });
    expect(report.findings).toEqual([
      expect.objectContaining({
        severity: 'error',
        message: expect.stringContaining('incompatible billing unit "image"'),
      }),
    ]);
  });

  it('allows for rounding in a starting price only, not in a detailed price', async () => {
    // $0.0479 a second, where OpenGen has $0.0475.
    const page = models.map((entry) =>
      entry.id === 'minimax/h3-max/text-to-video'
        ? { ...entry, pricing: { resolutions: [{ resolution: '480p', video: '0.0479' }] } }
        : entry,
    );
    const { findings } = await audit([findRoute('atlascloud-undisclosed/minimax-h3-max')], page);
    expect(findings).toEqual([
      expect.objectContaining({
        severity: 'drift',
        operation: 'text-to-video',
        tier: '480p',
        catalogValue: '$0.0475',
        liveValue: '$0.0479',
      }),
    ]);
  });

  it('reports a changed starting price next to a difference on another endpoint', async () => {
    const page = pageWith('minimax/h3-max/image-to-video', '"0.048"', '"0.05"').map((entry) =>
      entry.id === 'minimax/h3-max/text-to-video'
        ? { ...entry, pricing: { resolutions: [{ resolution: '480p', video: '0.06' }] } }
        : entry,
    );
    const { findings } = await audit([findRoute('atlascloud-undisclosed/minimax-h3-max')], page);
    expect(findings).toEqual([
      expect.objectContaining({ operation: 'text-to-video', tier: '480p', liveValue: '$0.06' }),
      expect.objectContaining({
        tier: 'starting price',
        catalogValue: '$0.048/s, list $0.05, 5% off',
        liveValue: '$0.05/s, list $0.05, 5% off',
        message: expect.stringContaining('minimax/h3-max/image-to-video'),
      }),
    ]);
  });

  it('still fails when our own price text lacks a charge', async () => {
    const image = findRoute('atlascloud-undisclosed/minimax-h3-image');
    const page = Object.values(image.upstreamEndpoints!).map((id) => {
      const [, our_price, billing_unit, official_price] = atlasCloudStartingPrices[id]![0].match(
        /^\$([\d.]+)(\S+), list \$([\d.]+), 10% off$/,
      )!;
      return {
        id,
        discount: '0.9',
        price_rows: [{ row_id: 'base', billing_unit, our_price, official_price }],
      };
    });
    expect((await audit([image], page)).summary).toMatchObject({ unchangedRoutes: 1 });
    const { findings } = await audit(
      [{ ...image, publishedPricing: { ...image.publishedPricing!, summary: 'Per image.' } }],
      page,
    );
    expect(findings).toContainEqual(
      expect.objectContaining({
        severity: 'error',
        message: expect.stringMatching(/^Catalog publishedPricing\.summary missing extra-MP/),
      }),
    );
  });

  it('fails for an endpoint whose starting price nobody has recorded', async () => {
    const page = models.map((entry) => ({ ...entry, id: entry.id.replace('2.0/', '9.0/') }));
    const route = {
      ...seedance,
      upstreamEndpoints: { 'text-to-video': 'bytedance/seedance-9.0/text-to-video' },
    };
    const { findings } = await audit([route], page);
    expect(findings).toEqual([
      expect.objectContaining({
        severity: 'error',
        message: expect.stringContaining('bytedance/seedance-9.0/text-to-video'),
      }),
    ]);
  });

  it('fails when the page no longer lists an endpoint', async () => {
    const page = models.filter((entry) => entry.id !== 'bytedance/seedance-2.0/image-to-video');
    const report = await audit([seedance], page);
    expect(report.summary).toMatchObject({ errorRoutes: 1, unchangedRoutes: 0 });
  });

  it('finds the endpoint of a route that has no endpoint per operation', async () => {
    const id = 'bytedance/seedance-2.0/text-to-video';
    const report = await audit([{ ...seedance, upstreamEndpoints: {}, upstreamModelId: id }]);
    expect(report.findings).toEqual([]);
    expect(report.summary).toMatchObject({ unchangedRoutes: 1 });
  });

  it('verifies a model with a single price, and allows for the rounding on the page', async () => {
    const same = await audit([speech]);
    expect(same.findings).toEqual([]);
    expect(same.summary).toMatchObject({ verifiedRoutes: 1, unchangedRoutes: 0 });
    const changed = await audit([speech], pageWith('xai/tts-v1', '"0.016"', '"0.019"'));
    expect(changed.findings).toEqual([
      expect.objectContaining({ kind: 'rate-drift', catalogValue: '$0.0165', liveValue: '$0.019' }),
      // Correcting our price is one task, updating the record is another.
      expect.objectContaining({ kind: 'rate-drift', tier: 'starting price' }),
    ]);
  });

  it('reports a change that is smaller than the rounding it allows for', async () => {
    const { findings } = await audit([speech], pageWith('xai/tts-v1', '"0.016"', '"0.017"'));
    expect(findings).toEqual([
      expect.objectContaining({ severity: 'drift', tier: 'starting price' }),
    ]);
  });

  it('says in the report what was compared, and when the full prices were confirmed', async () => {
    const markdown = formatPricingAuditMarkdown(await audit([seedance, speech]));
    expect(markdown).toContain('**Verified clean:** 1 | **Unchanged:** 1 |');
    expect(markdown).toContain('No price differences found.');
    expect(markdown).toContain('## Starting prices without a change');
    expect(markdown).toContain('| atlascloud | 1 | 2026-12-28 |');
    expect(markdown).not.toContain('## Prices that could not be checked');
    expect(markdown).not.toContain('All audited catalog routes match');
    expect(markdown).toContain('have not changed since we recorded them');
  });

  it('knows why four models start lower on the page than what OpenGen charges', () => {
    // Atlas Cloud's price calculator confirmed our prices on 28 December. The page leaves out its
    // own 10% on FLUX 3, and the cost of thinking on Nano Banana 3.
    const recordOf = (endpoint: string) => atlasCloudStartingPrices[endpoint];
    const day = '2026-12-28';
    expect(recordOf('black-forest-labs/flux-3/text-to-video')).toEqual([
      '$0.17/s, list $0.17, no discount',
      day,
    ]);
    expect(recordOf('black-forest-labs/flux-3/edit')).toEqual([
      '$0.02/pic, list $0.02, no discount',
      day,
    ]);
    expect(recordOf('google/nano-banana-3/edit')).toEqual([
      '$0.026/pic, list $0.034, 25% off',
      day,
    ]);
    expect(recordOf('bytedance/seedream-v5.5/edit')).toEqual([
      '$0.014/pic, list $0.02, 30% off',
      day,
    ]);
  });

  it('shows the day the calculator confirmed the prices', () => {
    const routes = catalog.routes.filter(
      ({ id, status }) => id.startsWith('atlascloud-') && status !== 'retired',
    );
    expect(new Set(routes.map((route) => route.pricingSource.checkedAt))).toEqual(
      new Set(['2026-12-28']),
    );
    expect(new Set(Object.values(atlasCloudStartingPrices).map(([, day]) => day))).toEqual(
      new Set(['2026-12-28']),
    );
  });

  it.each([
    ['bytedance-seedance-2.0', '5.16', [84_370, 181_440, 449_064, 933_120]],
    ['bytedance-seedance-2.5', '7.8', [130_980, 281_678, 697_152]],
  ])('knows that %s has a token rate with video for each resolution', async (id, rate, prices) => {
    const route = findRoute(`atlascloud-undisclosed/${id}`);
    const pageAt = (withVideo: string) =>
      endpointsOf(route).map((endpoint) => ({
        id: endpoint,
        price_rows: [
          ...prices.map((micros, index) => ({
            row_id: route.resolutions[index]!.toLowerCase(),
            billing_unit: '/s (estimated)',
            our_price: String(micros / 1_000_000),
          })),
          {
            row_id: 'video-tokens-with-video',
            billing_unit: '/1M video tokens',
            our_price: withVideo,
          },
        ],
      }));
    expect((await audit([route], pageAt(rate))).findings).toEqual([]);
    const changed = (await audit([route], pageAt('9'))).findings.map(({ tier }) => tier);
    expect(changed).toEqual([
      'video-tokens-with-video (summary)',
      ...route.resolutions.map((tier) => `${tier.toLowerCase()} video-tokens-with-video`),
    ]);
  });

  it('has a record for every endpoint that OpenGen uses, and for no other', () => {
    const used = catalog.routes
      .filter((route) => route.id.startsWith('atlascloud-') && route.status !== 'retired')
      .flatMap(endpointsOf);
    expect(Object.keys(atlasCloudStartingPrices).sort()).toEqual([...new Set(used)].sort());
  });
});
