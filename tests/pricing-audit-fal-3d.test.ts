import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { Route } from '@media-router/contracts';
import { extractFalModelPrices } from '../packages/catalog/src/maintenance/fal-price-sentence.js';
import {
  auditCatalogPricing,
  extractFalModelPricing,
  formatPricingAuditMarkdown,
} from '../packages/catalog/src/maintenance/pricing-audit.js';

const fixture = <T>(name: string): T =>
  JSON.parse(
    readFileSync(new URL(`./fixtures/pricing-audit/${name}`, import.meta.url), 'utf8'),
  ) as T;
const { pages } = fixture<{ pages: Record<string, string> }>('fal-3d-pages.json');
const { models: atlasModels } = fixture<{ models: unknown[] }>('atlascloud-starting-prices.json');

const pageOf = (endpoint: string) => pages[`https://fal.ai/models/${endpoint}`]!;
const findRoute = (id: string) => catalog.routes.find((route) => route.id === id)!;
const falRoutes = catalog.routes.filter(
  (route) =>
    route.id.startsWith('fal-') &&
    route.publishedPricing?.outputRates?.some(
      (rate) => rate.unit === 'model' || rate.unit === 'session-second',
    ),
);

const audit = (routes: Route[], changedPages: Record<string, string> = {}) =>
  auditCatalogPricing({
    catalog: { ...catalog, routes },
    now: () => new Date('2026-12-27T17:00:00Z'),
    fetchImpl: async (input) => {
      const url = String(input);
      const body =
        changedPages[url] ??
        pages[url] ??
        (url === 'https://www.atlascloud.ai/pricing/models' ? JSON.stringify(atlasModels) : null);
      return body === null
        ? new Response('not saved', { status: 404 })
        : new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
    },
  });

/** The route with its text and rates changed, as if somebody had typed a wrong price. */
const withWrongPrice = (route: Route, rate: number, usdMicros: number): Route => {
  const published = route.publishedPricing!;
  return {
    ...route,
    publishedPricing: {
      ...published,
      outputRates: published.outputRates!.map((entry) =>
        entry.usdMicros === rate ? { ...entry, usdMicros } : entry,
      ),
    },
  };
};

const priced = (id: string, endpoint: string, from: string, to: string) => {
  const url = `https://fal.ai/models/${endpoint}`;
  expect(pages[url]).toContain(from);
  return audit([findRoute(id)], { [url]: pages[url]!.replaceAll(from, to) });
};

describe('fal 3D and world prices in the daily price check', () => {
  it('finds nothing wrong with prices that match the saved fal pages', async () => {
    expect(falRoutes.length).toBeGreaterThan(20);
    const report = await audit(falRoutes);
    expect(report.findings).toEqual([]);
    expect(report.summary.verifiedRoutes).toBe(falRoutes.length);
  });

  it('reports a wrong catalog price next to the price in the sentence, not the billing unit', async () => {
    const route = findRoute('fal-undisclosed/tencent-hunyuan-3d-3.6');
    const report = await audit([withWrongPrice(route, 1_300_000, 975_000)]);
    expect(report.findings).toEqual([
      expect.objectContaining({
        kind: 'rate-drift',
        severity: 'drift',
        operation: 'image-to-3d',
        catalogValue: '$0.975',
        liveValue: '$1.30',
      }),
    ]);
  });

  it('prefers the sentence to a unit price that says something else', async () => {
    // fal bills Meshy Rigging in "generations" of $0.80, and its page says $0.20 per request.
    const route = findRoute('fal-undisclosed/meshy-meshy-rigging');
    const report = await audit([withWrongPrice(route, 200_000, 800_000)]);
    expect(report.findings).toEqual([
      expect.objectContaining({ kind: 'rate-drift', catalogValue: '$0.80', liveValue: '$0.20' }),
    ]);
  });

  it('checks each size of a model that is priced by size', async () => {
    const report = await priced(
      'fal-undisclosed/microsoft-trellis-2',
      'fal-ai/trellis-2',
      '**$0.35** for 1536p',
      '**$0.45** for 1536p',
    );
    expect(report.findings).toContainEqual(
      expect.objectContaining({
        kind: 'rate-drift',
        operation: 'image-to-3d',
        tier: '1536',
        catalogValue: '$0.35',
        liveValue: '$0.45',
      }),
    );
  });

  it('reports an extra that costs something else now', async () => {
    // The page for text changes, and the page for images still names the old amount.
    const id = 'fal-undisclosed/tencent-hunyuan-3d-3.6';
    const report = await priced(
      id,
      'hunyuan-3d/v3.6/text-to-3d',
      '8k textures add **$0.10**',
      '8k textures add **$0.15**',
    );
    expect(report.findings).toEqual([
      expect.objectContaining({
        routeId: id,
        kind: 'rate-drift',
        severity: 'drift',
        catalogValue: '+$0.10',
        liveValue: '+$0.15',
      }),
    ]);
  });

  it('reports a listed price other than the default that has changed', async () => {
    const report = await priced(
      'fal-undisclosed/meshy-meshy-7-retexture',
      'meshy/v7/retexture',
      '**$0.45** at 8K',
      '**$0.55** at 8K',
    );
    expect(report.findings).toEqual([
      expect.objectContaining({
        kind: 'rate-drift',
        severity: 'drift',
        catalogValue: '$0.45',
        liveValue: '$0.55',
      }),
    ]);
  });

  // Each old price below is also the sum of another choice and an extra on the same model's pages.
  it.each([
    {
      name: 'an option on every page',
      id: 'fal-undisclosed/meshy-meshy-7.5',
      endpoints: ['meshy/v7.5/text-to-3d', 'meshy/v7.5/image-to-3d'],
      from: '**$1.40** with 8K textures',
      to: '**$1.60** with 8K textures',
      catalogValue: '$1.40',
      liveValue: '$1.60',
    },
    {
      name: 'an option on one page of two',
      id: 'fal-undisclosed/meshy-meshy-7.5',
      endpoints: ['meshy/v7.5/image-to-3d'],
      from: '**$1.40** with 8K textures',
      to: '**$1.60** with 8K textures',
      catalogValue: '$1.40',
      liveValue: '$1.60',
    },
    {
      name: 'an option that costs something else for each operation',
      id: 'fal-undisclosed/tencent-hunyuan-3d-3.6',
      endpoints: ['hunyuan-3d/v3.6/text-to-3d'],
      from: '**$0.60** for geometry only',
      to: '**$0.70** for geometry only',
      catalogValue: '$0.60',
      liveValue: '$0.70',
    },
    {
      name: 'the end of a range that another operation also has',
      id: 'fal-undisclosed/tripo-tripo-h3.1',
      endpoints: ['tripo3d/h3.1/text-to-3d'],
      from: '**$0.30** (with HD textures)',
      to: '**$0.40** (with HD textures)',
      catalogValue: '$0.50',
      liveValue: '$0.10, $0.20, $0.40',
    },
    {
      name: 'an extra on one of two pages with the same options',
      id: 'fal-undisclosed/hyper3d-rodin-2.5',
      endpoints: ['fal-ai/hyper3d/rodin/v2.5/text-to-3d'],
      from: 'an additional **$0.8**',
      to: 'an additional **$1.0**',
      catalogValue: '$1.20',
      liveValue: '$0.40',
    },
    {
      name: 'one of two prices for the same option',
      id: 'fal-undisclosed/tencent-hunyuan-3d-3.6',
      endpoints: ['hunyuan-3d/v3.6/image-to-3d'],
      from: '**$1.70** with textures or **$0.50**',
      to: '**$1.70** with textures or **$0.70**',
      catalogValue: '$0.50',
      liveValue: '$0.50, $0.70',
    },
  ])(
    'compares like with like: $name',
    async ({ id, endpoints, from, to, catalogValue, liveValue }) => {
      const changed = endpoints.map((endpoint) => {
        const url = `https://fal.ai/models/${endpoint}`;
        expect(pages[url]).toContain(from);
        return [url, pages[url]!.replaceAll(from, to)];
      });
      const report = await audit([findRoute(id)], Object.fromEntries(changed));
      expect(report.findings).toEqual([
        expect.objectContaining({ kind: 'rate-drift', severity: 'drift', catalogValue, liveValue }),
      ]);
    },
  );

  it.each([
    ['a price per unit', 'Your request will cost **$0.02** per unit.'],
    ['no price at all', 'Pricing depends on the options you choose.'],
    ['only extras', '8k textures add **$0.10**.'],
  ])('says it could not read a sentence with %s', async (_, sentence) => {
    const report = await priced(
      'fal-undisclosed/hyper3d-rigging',
      'hyper3d/rigging',
      'Your request will cost $0.2 per request.',
      sentence,
    );
    expect(report.findings).toEqual([
      expect.objectContaining({
        kind: 'parse-error',
        severity: 'error',
        message: expect.stringContaining(sentence.replaceAll('**', '')),
      }),
    ]);
  });

  it('reads the unit price when fal marks the missing sentence as undefined', async () => {
    const url = 'https://fal.ai/models/speridlabs/idol';
    const page = pages[url]!;
    expect(page).not.toContain('pricingInfoOverride');
    const marked = page.replace(
      '\\"billing_unit\\"',
      '\\"pricingInfoOverride\\":\\"$undefined\\",\\"billing_unit\\"',
    );
    expect(marked).not.toBe(page);
    const report = await audit([findRoute('fal-undisclosed/speridlabs-idol')], { [url]: marked });
    expect(report.findings).toEqual([]);
  });

  it('does not take the price of a billing unit for the price of a model', async () => {
    const report = await priced(
      'fal-undisclosed/hyper3d-rigging',
      'hyper3d/rigging',
      '\\"pricingInfoOverride\\":\\"Your request will cost $0.2 per request.\\"',
      '\\"pricingInfoOverride\\":null',
    );
    expect(report.findings).toEqual([
      expect.objectContaining({ kind: 'parse-error', severity: 'error' }),
    ]);
  });

  it('reads the price of a world session from the page written for assistants', async () => {
    const report = await priced(
      'fal-undisclosed/alibaba-abot-world-0',
      'alibaba/abot-world-0/llms.txt',
      '$0.00125',
      '$0.0025',
    );
    expect(report.findings).toEqual([
      expect.objectContaining({
        kind: 'rate-drift',
        catalogValue: '$0.00125',
        liveValue: '$0.0025',
      }),
    ]);
  });

  it('does not take an old input field for a retired model', () => {
    const page = pageOf('meshy/v7.5/image-to-3d');
    expect(page).toContain(
      '\\"symmetry_mode\\":{\\"title\\":\\"Symmetry Mode\\",\\"deprecated\\":true',
    );
    expect(extractFalModelPricing(page).deprecated).toBe(false);
    expect(
      extractFalModelPricing(page.replace('\\"deprecated\\":false', '\\"deprecated\\":true'))
        .deprecated,
    ).toBe(true);
  });

  it('separates the choices from the extras in a price sentence', () => {
    expect(
      extractFalModelPrices(
        'Your request will cost **$0.50** per generation, or **$0.30** for geometry only. ' +
          'PBR materials, multi-view images and a custom face count each add **$0.20**.',
      ),
    ).toEqual({
      defaultMicros: 500_000,
      choices: [
        { label: 'per generation', usdMicros: 500_000 },
        { label: 'for geometry only', usdMicros: 300_000 },
      ],
      extras: [
        { label: 'PBR materials', usdMicros: 200_000 },
        { label: 'multi-view images', usdMicros: 200_000 },
        { label: 'a custom face count', usdMicros: 200_000 },
      ],
    });
    // The price with textures is the default, wherever it stands in the sentence.
    expect(
      extractFalModelPrices(
        'A base model without textures costs **$0.80**. Adding 2K or 4K textures brings the ' +
          'total to **$1.20**, or **$1.40** with 8K textures.',
      )?.defaultMicros,
    ).toBe(1_200_000);
  });
});

describe('Atlas Cloud prices in the daily price check', () => {
  const startingPriceRoute = findRoute('atlascloud-undisclosed/minimax-h3-max');

  it('says once per route that the page has starting prices only', async () => {
    const report = await audit([startingPriceRoute]);
    expect(report.findings).toEqual([
      expect.objectContaining({
        kind: 'parse-error',
        severity: 'error',
        message: expect.stringContaining('one starting price per model'),
      }),
    ]);
  });

  it('allows for the rounding of those starting prices, and still reports a change', async () => {
    const speech = findRoute('atlascloud-undisclosed/xai-grok-tts');
    expect((await audit([speech])).findings).toEqual([]);
    const report = await auditCatalogPricing({
      catalog: { ...catalog, routes: [speech] },
      fetchImpl: async () =>
        new Response(JSON.stringify(atlasModels).replaceAll('"0.016"', '"0.019"'), { status: 200 }),
    });
    expect(report.findings).toEqual([
      expect.objectContaining({ kind: 'rate-drift', catalogValue: '$0.0165', liveValue: '$0.019' }),
    ]);
  });
});

describe('the report of the daily price check', () => {
  it('lists price differences first, and one line for each source it could not read', async () => {
    const hunyuan = findRoute('fal-undisclosed/tencent-hunyuan-3d-3.6');
    const atlas = catalog.routes.filter(
      (route) =>
        ['minimax/h3-max', 'bytedance/seedance-2.0'].includes(route.modelId) &&
        route.id.startsWith('atlascloud-undisclosed/'),
    );
    expect(atlas).toHaveLength(2);
    const report = await audit([withWrongPrice(hunyuan, 1_300_000, 975_000), ...atlas]);
    const markdown = formatPricingAuditMarkdown(report);
    const [differences, unread] = markdown.split('## Prices that could not be checked');

    expect(differences).toContain('## Price differences');
    expect(differences).toContain('| $0.975 | $1.30 |');
    expect(differences).not.toContain('atlascloud-undisclosed/');
    expect(unread!.match(/^\| atlascloud /gm)).toHaveLength(1);
    expect(unread).toContain('| 2 |');
    for (const route of atlas) expect(unread).toContain(route.id);
  });

  it('lists a model that the provider removed as a notice, not as a price difference', async () => {
    const report = await priced(
      'fal-undisclosed/tencent-hunyuan-3d-3.1-rapid',
      'fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d',
      '\\"removed\\":false',
      '\\"removed\\":true',
    );
    const [differences, notices] = formatPricingAuditMarkdown(report).split('## Provider notices');
    expect(differences).toContain('No price differences found.');
    expect(notices).toContain(
      '`fal-undisclosed/tencent-hunyuan-3d-3.1-rapid` (text-to-3d) | removed',
    );
  });

  it('says so when no price differs but some could not be read', async () => {
    const report = await audit([findRoute('atlascloud-undisclosed/minimax-h3-max')]);
    expect(formatPricingAuditMarkdown(report)).toContain('No price differences found.');
  });
});

describe('the date a price was checked', () => {
  it('is the date written next to the price, not the date of the last audit', () => {
    const wrong = catalog.routes.filter(
      (route) =>
        route.publishedPricing &&
        route.pricingSource.checkedAt !== route.publishedPricing.source.checkedAt,
    );
    expect(wrong.map((route) => route.id)).toEqual([]);
    // Added after the audit of 22 December, which therefore never checked them.
    expect(findRoute('fal-undisclosed/meshy-meshy-7.5').pricingSource.checkedAt).toBe('2026-12-16');
    // Checked by that audit.
    expect(findRoute('fal-undisclosed/minimax-h3').pricingSource.checkedAt).toBe('2026-12-22');
    expect(findRoute('atlascloud-undisclosed/google-nano-banana-3').pricingSource.checkedAt).toBe(
      '2026-12-22',
    );
  });
});
