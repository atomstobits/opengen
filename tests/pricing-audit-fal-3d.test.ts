import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { Route } from '@media-router/contracts';
import { extractFalModelPrices } from '../packages/catalog/src/maintenance/fal-price-sentence.js';
import {
  auditCatalogPricing,
  extractFalModelPricing,
  extractFalRemovalDates,
  formatPricingAuditMarkdown,
} from '../packages/catalog/src/maintenance/pricing-audit.js';

const fixture = <T>(name: string): T =>
  JSON.parse(
    readFileSync(new URL(`./fixtures/pricing-audit/${name}`, import.meta.url), 'utf8'),
  ) as T;
const { pages } = fixture<{ pages: Record<string, string> }>('fal-3d-pages.json');
const { models: atlasModels } = fixture<{ models: unknown[] }>('atlascloud-starting-prices.json');

// The day the pages were saved. Later, the check leaves out the routes that have closed.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-27T17:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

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

describe('removal dates on fal pages', () => {
  const PRO = 'fal-undisclosed/tencent-hunyuan-3d-3.1-pro';
  const RAPID = 'fal-undisclosed/tencent-hunyuan-3d-3.1-rapid';
  const TEXT = 'fal-ai/hunyuan-3d/v3.1/pro/text-to-3d';
  const IMAGE = 'fal-ai/hunyuan-3d/v3.1/pro/image-to-3d';
  const SENTENCE = 'This model will be removed on February 8, 2027.';
  const NOTICES = /\\"endpointMessages\\":\[.*\](?=}"\]\)<)/;
  const noDate = (id: string): Route => ({ ...findRoute(id), retirement: undefined });
  const change = (endpoints: string[], from: string | RegExp, to: string) =>
    Object.fromEntries(
      endpoints.map((endpoint) => {
        const changed = pageOf(endpoint).replace(from, to);
        expect(changed).not.toBe(pageOf(endpoint));
        return [`https://fal.ai/models/${endpoint}`, changed];
      }),
    );
  const notice = (message: string) =>
    `\\"endpointMessages\\":[{\\"kind\\":\\"deprecation\\",\\"message\\":\\"${message}\\"}]`;

  it('finds nothing when the catalog has the same date', async () => {
    expect(pageOf(TEXT)).toContain(SENTENCE);
    expect((await audit([findRoute(PRO), findRoute(RAPID)])).findings).toEqual([]);
  });

  it('reports a date that the catalog does not have, and says where to put it', async () => {
    const report = await audit([noDate(PRO)]);
    expect(report.findings).toEqual([
      expect.objectContaining({
        routeId: PRO,
        kind: 'removal-date',
        severity: 'drift',
        catalogValue: 'no date',
        liveValue: '2027-02-08',
        sourceUrl: `https://fal.ai/models/${TEXT}`,
      }),
    ]);
    const { message } = report.findings[0]!;
    expect(message).toContain(TEXT);
    expect(message).toContain(IMAGE);
    expect(message).toMatch(/packages\/contracts\/src\/lifecycle\.ts.*routeRetirements/);
    expect(message).toContain('modelLifecycles');
    // This count is what makes the daily job open or update the issue.
    expect(report.summary.driftCount).toBe(1);
    const [removals, prices] = formatPricingAuditMarkdown(report).split('## Price differences');
    expect(removals).toContain(`## Removal dates to update\n\n- \`${PRO}\`: ${message}`);
    expect(prices).toContain('No price differences found.');
    expect(prices).not.toContain(PRO);
    // The daily job finds the section by its title and copies it into a comment.
    const job = new URL('../.github/workflows/daily-pricing-check.yml', import.meta.url);
    expect(readFileSync(job, 'utf8')).toContain('/^## Removal dates to update$/');
  });

  it.each([
    ['a later date on every page', [TEXT, IMAGE], 'March 1, 2027', '2027-03-01'],
    ['an earlier date on one page', [IMAGE], 'January 20, 2027', '2027-01-20'],
  ])('reports %s', async (_, endpoints, day, liveValue) => {
    const report = await audit(
      [findRoute(PRO)],
      change(endpoints, 'removed on February 8, 2027', `removed on ${day}`),
    );
    expect(report.findings).toEqual([
      expect.objectContaining({ kind: 'removal-date', catalogValue: '2027-02-08', liveValue }),
    ]);
    for (const endpoint of [TEXT, IMAGE])
      expect(report.findings[0]!.message.includes(endpoint)).toBe(endpoints.includes(endpoint));
  });

  it('reports a date that fal has taken back, once no page shows it', async () => {
    const none = '\\"endpointMessages\\":[]';
    expect((await audit([findRoute(PRO)], change([TEXT], NOTICES, none))).findings).toEqual([]);
    const report = await audit([findRoute(PRO)], change([TEXT, IMAGE], NOTICES, none));
    expect(report.findings).toEqual([
      expect.objectContaining({
        kind: 'removal-date',
        severity: 'drift',
        catalogValue: '2027-02-08',
        liveValue: 'no date',
        message: expect.stringContaining('packages/contracts/src/lifecycle.ts'),
      }),
    ]);
  });

  it('does not say that fal took a date back when a page could not be read', async () => {
    const changed = change([TEXT], NOTICES, '\\"endpointMessages\\":[]');
    const report = await auditCatalogPricing({
      catalog: { ...catalog, routes: [findRoute(PRO)] },
      fetchImpl: async (input) =>
        String(input).endsWith(TEXT)
          ? new Response(changed[String(input)])
          : new Response('busy', { status: 429 }),
    });
    expect(report.findings.map(({ kind }) => kind)).toEqual(['fetch-error']);
  });

  it('reads the sentence that fal shows after the day', async () => {
    // Word for word from fal-ai/bytedance/seedance/v1.5/pro/text-to-video.
    const sentence =
      'This model was removed on November 11, 2026. API requests are no longer supported.';
    const report = await audit(
      [noDate('fal-undisclosed/hyper3d-rigging')],
      change(['hyper3d/rigging'], NOTICES, notice(sentence)),
    );
    expect(report.findings).toEqual([
      expect.objectContaining({ kind: 'removal-date', liveValue: '2026-11-11' }),
    ]);
  });

  it('reads a list of notices in the forms that a page can write it', () => {
    const dates = (...parts: string[]) =>
      extractFalRemovalDates(
        parts
          .map((part) => `<script>self.__next_f.push([1,${JSON.stringify(part)}])</script>`)
          .join('\n'),
      );
    const list = (notices: unknown) => `{"endpointMessages":${JSON.stringify(notices)},"tags":[]}`;
    const removal = { kind: 'deprecation', message: `See [v3.6]. ${SENTENCE}` };
    expect(dates(list([]))).toEqual([]);
    expect(dates(list([{ kind: 'info', message: 'Now faster.' }, removal]))).toEqual([
      '2027-02-08',
    ]);
    // A page is sent in parts, and a part can end in the middle of a sentence.
    const text = list([removal]);
    const middle = text.indexOf('February') + 3;
    expect(dates(text.slice(0, middle), text.slice(middle))).toEqual(['2027-02-08']);
    // A pointer to another part of the page, and a list that is cut short: somebody has to look.
    expect(dates(list([null, '$14a']))).toEqual([null, null]);
    expect(dates('{"endpointMessages":[{"kind":["deprecation"]}]}')).toEqual([null]);
    expect(dates('{"messages":[]}')).toBeNull();
  });

  it('reports a notice whose date it cannot read, also when the catalog says "deprecated"', async () => {
    const route = noDate('fal-undisclosed/hyper3d-rigging');
    const pagesWithNotice = change(['hyper3d/rigging'], NOTICES, notice('This model goes soon.'));
    const report = await audit([route], pagesWithNotice);
    expect(report.findings).toEqual([
      expect.objectContaining({ kind: 'removal-date', liveValue: 'a notice without a date' }),
    ]);
    const known: Route = {
      ...route,
      pricingSource: { ...route.pricingSource, note: 'fal marks this endpoint deprecated.' },
    };
    expect((await audit([known], pagesWithNotice)).findings).toEqual([
      expect.objectContaining({ liveValue: 'a notice without a date' }),
    ]);
  });

  it.each(['retired on January 20, 2027', 'removed on 2027-01-20', 'removed on 20 January 2027'])(
    'reports "%s" on one page while another page still has the date we hold',
    async (words) => {
      const changed = change([IMAGE], NOTICES, notice(`This model will be ${words}.`));
      expect((await audit([findRoute(PRO)], changed)).findings).toEqual([
        expect.objectContaining({
          kind: 'removal-date',
          liveValue: 'a notice without a date',
          message: expect.stringContaining(IMAGE),
        }),
      ]);
    },
  );

  it('reads the notice on a page whose status is a word it does not know', async () => {
    const page = 'tripo3d/h3.5/text-to-3d';
    const changed = change([page], NOTICES, notice(SENTENCE));
    const url = `https://fal.ai/models/${page}`;
    const report = await audit([findRoute('fal-undisclosed/tripo-tripo-h3.5')], {
      ...changed,
      [url]: changed[url]!.replace(/(\\"status\\":\\")public/g, '$1deprecating'),
    });
    expect(report.findings).toContainEqual(
      expect.objectContaining({ kind: 'removal-date', liveValue: '2027-02-08' }),
    );
  });

  it.each([
    ['a world model', 'fal-undisclosed/alibaba-abot-world-0', 'alibaba/abot-world-0'],
    [
      'an endpoint for several images',
      'fal-undisclosed/tripo-tripo-h3.5',
      'tripo3d/h3.5/multiview-to-3d',
    ],
  ])('sees a date on the page of %s', async (_, id, endpoint) => {
    const report = await audit([findRoute(id)], change([endpoint], NOTICES, notice(SENTENCE)));
    expect(report.findings).toEqual([
      expect.objectContaining({
        kind: 'removal-date',
        liveValue: '2027-02-08',
        message: expect.stringContaining(endpoint),
      }),
    ]);
  });

  it('compares a date that the maker gave only with an earlier one from fal', async () => {
    const source = { url: 'https://developers.openai.com/api/docs/deprecations', checkedAt: '' };
    const from = (removedOn: string): Route => ({
      ...findRoute(PRO),
      retirement: { ...findRoute(PRO).retirement!, removedOn, source },
    });
    expect((await audit([from('2027-02-01')])).findings).toEqual([]);
    expect((await audit([from('2027-03-01')])).findings).toEqual([
      expect.objectContaining({ catalogValue: '2027-03-01', liveValue: '2027-02-08' }),
    ]);
    const rigging = { ...findRoute('fal-undisclosed/hyper3d-rigging') };
    rigging.retirement = from('2027-03-01').retirement;
    expect((await audit([rigging])).findings).toEqual([]);
  });

  it('says so once when fal pages have no place for notices any more', async () => {
    const renamed = change([TEXT, IMAGE], 'endpointMessages', 'messages');
    const report = await audit([findRoute(PRO)], renamed);
    expect(report.findings).toEqual([
      expect.objectContaining({
        kind: 'parse-error',
        severity: 'error',
        message: expect.stringContaining('removal date'),
      }),
    ]);
  });

  it('says so too when the page has a status it does not know', async () => {
    const url = 'https://fal.ai/models/hyper3d/rigging';
    const renamed = change(['hyper3d/rigging'], 'endpointMessages', 'messages')[url]!;
    const unknown = renamed.replace(/(\\"status\\":\\")public/g, '$1deprecating');
    expect(unknown).not.toBe(renamed);
    const report = await audit([findRoute('fal-undisclosed/hyper3d-rigging')], { [url]: unknown });
    expect(report.findings).toEqual([
      expect.objectContaining({
        kind: 'parse-error',
        message: expect.stringContaining('removal date'),
      }),
    ]);
  });

  it('takes the date as the notice of a model that fal also marks deprecated', async () => {
    const marked = change([TEXT, IMAGE], '\\"deprecated\\":false', '\\"deprecated\\":true');
    expect((await audit([findRoute(PRO)], marked)).findings).toEqual([]);
  });

  it('reads the page of every endpoint that the fal adapter names itself', async () => {
    const engine = ['fal', 'fal-3d']
      .map((name) =>
        readFileSync(new URL(`../packages/engine/src/${name}.ts`, import.meta.url), 'utf8'),
      )
      .join('\n');
    const endpoints = [
      ...engine.matchAll(/(?:queue\.fal\.run\/|multiviewEndpoint: ')([\w.-]+(?:\/[\w.-]+)+)'/g),
    ].map((match) => `https://fal.ai/models/${match[1]}`);
    expect(endpoints).toHaveLength(5);
    const fetched: string[] = [];
    await auditCatalogPricing({
      providers: ['fal'],
      fetchImpl: async (input) => {
        fetched.push(String(input));
        return new Response('not saved', { status: 404 });
      },
    });
    expect(fetched).toEqual(expect.arrayContaining(endpoints));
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
