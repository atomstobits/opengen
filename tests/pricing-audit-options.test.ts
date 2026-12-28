import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { Route } from '@media-router/contracts';
import { auditCatalogPricing } from '../packages/catalog/src/maintenance/pricing-audit.js';

const { pages } = JSON.parse(
  readFileSync(
    new URL('./fixtures/pricing-audit/option-and-token-pages.json', import.meta.url),
    'utf8',
  ),
) as { pages: Record<string, string> };

const RUNWAY = 'https://docs.dev.runwayml.com/guides/pricing/';
const REPLICATE = 'https://replicate.com/tencent/hunyuan-3d-3.6';
const BYTEPLUS = 'https://docs.byteplus.com/en/docs/modelark/model-pricing';
const ANTHROPIC = 'https://platform.claude.com/docs/en/about-claude/pricing';
const OPENAI = 'https://developers.openai.com/api/docs/pricing';
const GUIDE = 'https://opengen.dev/docs/guides/code-to-video';

const findRoute = (id: string) => catalog.routes.find((route) => route.id === id)!;
const trellis = findRoute('runway-undisclosed/microsoft-trellis-2');
const tripo = findRoute('runway-undisclosed/tripo-tripo-h3.1');
const hunyuanPro = findRoute('runway-undisclosed/tencent-hunyuan-3d-3.1-pro');
const hunyuan = findRoute('replicate-undisclosed/tencent-hunyuan-3d-3.6');
const rodin = findRoute('byteplus-modelark-ap-southeast-1/hyper3d-rodin-2');
const opus = findRoute('opengen-render/anthropic-claude-opus-5.6');
const astra = findRoute('opengen-render/openai-gpt-6.3-astra');
const olderAstra = findRoute('opengen-render/openai-gpt-6.2-astra');
const blender = findRoute('opengen-render/opengen-blender-render');

const audit = (routes: Route[], changed: Record<string, string> = {}) =>
  auditCatalogPricing({
    catalog: { ...catalog, routes },
    fetchImpl: async (input) => {
      const body = changed[String(input)] ?? pages[String(input)];
      return body === undefined
        ? new Response('not saved', { status: 404 })
        : new Response(body, { status: 200 });
    },
  });

/** The findings for one route after a change to a page, as [what, our price, their price]. */
const after = async (route: Route, url: string, from: string, to: string) => {
  expect(pages[url]!.split(from)).toHaveLength(2);
  const { findings } = await audit([route], { [url]: pages[url]!.replace(from, () => to) });
  return findings.map(({ severity, operation, tier, catalogValue, liveValue, message }) => ({
    severity,
    what: [operation, tier].filter(Boolean).join(' '),
    prices: [catalogValue, liveValue],
    message,
  }));
};
const drift = (what: string, ours: string, theirs: string) =>
  expect.objectContaining({ severity: 'drift', what, prices: [ours, theirs] });
const error = (message: string | RegExp) =>
  expect.objectContaining({ severity: 'error', message: expect.stringMatching(message) });

describe('prices with options and token prices in the daily price check', () => {
  it('verifies every route whose prices match the saved pages', async () => {
    const routes = [
      ...[trellis, tripo, hunyuanPro, hunyuan, rodin],
      ...[opus, astra, olderAstra, blender],
    ];
    const report = await audit(routes);
    expect(report.findings).toEqual([]);
    expect(report.summary).toMatchObject({ verifiedRoutes: routes.length, errorRoutes: 0 });
  });

  it('reports a changed price of one size', async () => {
    expect(await after(trellis, RUNWAY, '35 at `1536`', '40 at `1536`')).toEqual([
      drift('image-to-3d 1536', '$0.35', '$0.40'),
    ]);
  });

  it('reports a changed extra where it applies, and not again for every combination', async () => {
    const geometry = 'Detailed geometry: `geometryQuality: "detailed"` | 20';
    expect(await after(tripo, RUNWAY, geometry, geometry.replace('20', '25'))).toEqual([
      drift('text-to-3d detailed geometry', '$0.40', '$0.45'),
      drift('image-to-3d detailed geometry', '$0.50', '$0.55'),
    ]);
    const views = 'More than one reference image | 15';
    expect(await after(hunyuanPro, RUNWAY, views, views.replace('15', '20'))).toEqual([
      drift('image-to-3d several images', '$0.53', '$0.58'),
    ]);
  });

  it('reports a changed base price once for each operation', async () => {
    expect(await after(tripo, RUNWAY, '| 10 for text input', '| 12 for text input')).toEqual([
      drift('text-to-3d', '$0.20', '$0.22'),
    ]);
  });

  it('fails when Runway lists a charge that OpenGen does not know', async () => {
    const row = '| Detailed geometry: `geometryQuality: "detailed"` | 20 |';
    expect(await after(tripo, RUNWAY, row, `${row}\n| Quad mesh: \`quad: true\` | 5 |`)).toEqual([
      error(/Quad mesh/),
    ]);
  });

  it.each([
    ['the model', trellis, '`trellis_2`', '`trellis_3`', /do not list trellis_2 exactly once/],
    [
      'the prices of a model',
      tripo,
      '10 for text input or 20 for image input',
      'see below',
      /tripo3d_h3_1 has a new form/,
    ],
    [
      'the table with the options',
      hunyuanPro,
      '## Hunyuan 3D 3.1 Pro options',
      '## Options',
      /"Hunyuan 3D 3\.1 Pro options" has no price/,
    ],
    [
      'the price of a credit',
      trellis,
      'One credit costs $0.01',
      'Credits differ by plan',
      /no longer says what a credit costs/,
    ],
  ])('fails when Runway no longer shows %s', async (_, route, from, to, message) => {
    expect(await after(route, RUNWAY, from, to)).toEqual([error(message)]);
  });

  it('reads a price in fractions of a credit', async () => {
    const geometry = 'Detailed geometry: `geometryQuality: "detailed"` | 20';
    expect(await after(tripo, RUNWAY, geometry, `${geometry}.5`)).toEqual([
      drift('text-to-3d detailed geometry', '$0.40', '$0.405'),
      drift('image-to-3d detailed geometry', '$0.50', '$0.505'),
    ]);
    expect(await after(trellis, RUNWAY, '35 at `1536`', '35.5 at `1536`')).toEqual([
      drift('image-to-3d 1536', '$0.35', '$0.355'),
    ]);
  });

  it.each([
    [
      'a range',
      tripo,
      '`geometryQuality: "detailed"` | 20',
      '`geometryQuality: "detailed"` | 20–40',
    ],
    ['a price per image', hunyuanPro, '15 total, not per image', '15 per image'],
    ['another charge on the base price', hunyuanPro, '| 38, plus 15', '| 38 to 45, plus 15'],
    [
      'another charge on every request',
      tripo,
      'plus texture and',
      'plus 5 for exports, texture and',
    ],
    ['a size without a price', trellis, '35 at `1536`', '35 or more at `1536`'],
  ])('fails when Runway lists %s', async (_, route, from, to) => {
    expect(await after(route, RUNWAY, from, to)).toEqual([
      error(/has no price for|has a new form/),
    ]);
  });

  it('adds up the credits of Hunyuan 3D 3.1 Pro as Runway does, and rounds up once', async () => {
    // 37.5 + 15.5 is 53 credits, as before. Only our words about the extra are out of date.
    const pbr = 'PBR materials: `enablePbr: true` | 15';
    expect(await after(hunyuanPro, RUNWAY, pbr, `${pbr}.5`)).toEqual([
      expect.objectContaining({ severity: 'drift', what: 'text about the price' }),
    ]);
    const page = pages[RUNWAY]!.replace('| 38, plus', '| 40, plus').replace('37.5-', '39.5-');
    const { findings } = await audit([hunyuanPro], {
      [RUNWAY]: page.replace('**38 credits ($0.38)**', '**40 credits ($0.40)**'),
    });
    expect(findings).toEqual([
      expect.objectContaining({ operation: 'text-to-3d', liveValue: '$0.40' }),
      expect.objectContaining({ operation: 'image-to-3d', liveValue: '$0.40' }),
    ]);
  });

  it.each([
    [hunyuanPro, '| 38, plus', '| 40, plus'],
    [hunyuanPro, 'rounded up once to a whole credit', 'rounded up for each option'],
    [
      tripo,
      'Additional reference views do not add charges.',
      'Each reference view adds 5 credits.',
    ],
    [trellis, 'settings do not change the price', 'settings add 5 credits each'],
  ])('fails when a sentence that our price relies on changes ($id)', async (route, from, to) => {
    expect(await after(route, RUNWAY, from, to)).toEqual([error(/Runway/)]);
  });

  it('fails when a price table has another column, or a second table lists the model', async () => {
    const withColumn = (page: string, title: string, model: string) =>
      page
        .split('\n')
        .map((line) => {
          if (line.includes(title)) return `${line} Export fee |`;
          if (/^\|[-:| ]+\|$/.test(line)) return `${line}---|`;
          return line.startsWith('|') ? `${line} ${line.includes(model) ? '$0.10' : ''} |` : line;
        })
        .join('\n');
    for (const [route, url, title, model] of [
      [rodin, BYTEPLUS, 'Calculation formula', 'hyper3d-gen2-260112'],
      [trellis, RUNWAY, 'Credits per mesh', '`trellis_2`'],
      [hunyuanPro, RUNWAY, 'Additional credits', 'PBR materials'],
      [opus, ANTHROPIC, 'Base input tokens', 'Claude Opus 5.6'],
    ] as const) {
      const { findings } = await audit([route], { [url]: withColumn(pages[url]!, title, model) });
      expect(findings).toEqual([expect.objectContaining({ severity: 'error', sourceUrl: url })]);
    }
    const second = '| Model | Credits per mesh |\n| - | - |\n| `trellis_2` | 60 at `1024` |\n\n';
    const next = "Trellis 2's `textureSize`";
    expect(await after(trellis, RUNWAY, next, second + next)).toEqual([error(/exactly once/)]);
  });

  it.each([
    [trellis, RUNWAY, '| Model | Credits per mesh |', '| Model | Credits per 1,000 faces |'],
    [
      hunyuanPro,
      RUNWAY,
      'Pro options\n\n| Option | Additional credits |',
      'Pro options\n\n| Option | Credits per view |',
    ],
    [astra, OPENAI, 'Prices per 1M tokens.', 'Prices per 100K tokens.'],
  ])('fails when the unit next to a table changes ($id)', async (route, url, from, to) => {
    expect(await after(route, url, from, to)).toEqual([error(/another unit/)]);
  });

  it.each([
    [astra, OPENAI, 'up to 272,000 input tokens', 'up to 128,000 input tokens'],
    [astra, OPENAI, 'use **Short** for', 'the rates depend on'],
    [opus, ANTHROPIC, '(except Claude Haiku 5.5)', '(except Claude Haiku 5.5 and Claude Opus 5.6)'],
    [opus, ANTHROPIC, 'at the same per-token rate as', 'at twice the per-token rate of'],
  ])('fails when a long request may cost more ($id)', async (route, url, from, to) => {
    expect(await after(route, url, from, to)).toEqual([error(/long/)]);
  });

  it('fails when a page lists a model twice', async () => {
    const mesh = '| `hunyuan_3d_3_1_pro` | 38, plus 15 for each enabled option below |';
    const dearerMesh = mesh.replace('38', '50');
    expect(await after(hunyuanPro, RUNWAY, mesh, `${mesh}\n${dearerMesh}`)).toEqual([
      error(/hunyuan_3d_3_1_pro/),
    ]);
    const next = '| Claude Opus 5.5 | $4 / MTok |';
    const row = '| Claude Opus 5.6 | $6 / MTok | $7 / MTok | $9 / MTok | $1 / MTok | $30 / MTok |';
    expect(await after(opus, ANTHROPIC, next, `${row}\n${next}`)).toEqual([
      error(/Claude Opus 5\.6/),
    ]);
  });

  it('fails when a token price has another unit or is a range', async () => {
    const cells = '| Claude Opus 5.6 | $4 / MTok |';
    for (const price of ['$4 / KTok', '$4–$6 / MTok']) {
      const changed = cells.replace('$4 / MTok', price);
      expect(await after(opus, ANTHROPIC, cells, changed)).toEqual([error(/Claude Opus 5\.6/)]);
    }
  });

  it('fails when Runway has a second price or a new condition for an option', async () => {
    const row = '| PBR materials: `enablePbr: true` | 15 |';
    const second = '| PBR materials in 4K: `enablePbr: true` | 25 |';
    expect(await after(hunyuanPro, RUNWAY, row, `${row}\n${second}`)).toEqual([
      error(/PBR materials in 4K/),
    ]);
    const label = 'PBR materials: `enablePbr: true`';
    expect(await after(hunyuanPro, RUNWAY, label, `${label}, up to 500,000 faces`)).toEqual([
      error(/up to 500,000 faces/),
    ]);
  });

  it("does not take OpenAI's prices for faster answers when a standard price is unclear", async () => {
    const row = '| gpt-6.3-astra | $8.00 |';
    expect(await after(astra, OPENAI, row, '| gpt-6.3-astra | from $8.00 |')).toEqual([
      error(/gpt-6\.3-astra|GPT-6\.3 Astra/),
    ]);
  });

  it('compares both versions of Hunyuan 3D 3.6 on Replicate, and the price of an extra', async () => {
    expect(await after(hunyuan, REPLICATE, '"price": "$0.30"', '"price": "$0.35"')).toEqual([
      drift('text-to-3d without textures', '$0.30', '$0.35'),
      drift('image-to-3d without textures', '$0.30', '$0.35'),
    ]);
    const changed = pages[REPLICATE]!.replaceAll('$0.20', '$0.25');
    const { findings } = await audit([hunyuan], { [REPLICATE]: changed });
    expect(findings.map(({ operation, tier }) => `${operation} ${tier}`)).toEqual([
      'text-to-3d PBR',
      'text-to-3d custom face count',
      'image-to-3d PBR',
      'image-to-3d custom face count',
    ]);
  });

  it('fails when the words on Replicate name another price, or other options', async () => {
    const words = 'plus $0.20 each for PBR materials or a custom face count';
    for (const changed of [
      words.replace('0.20', '0.40'),
      words.replace('or a', 'or several images or a'),
    ]) {
      expect(await after(hunyuan, REPLICATE, words, changed)).toEqual([error(/Replicate/)]);
    }
  });

  it.each([
    ['a qualified price', '"price": "$0.50"', '"price": "from $0.50"'],
    ['a price per second', '"price": "$0.50"', '"price": "$0.50 per second"'],
    ['another currency', '"price": "$0.50"', '"price": "€0.50"'],
    [
      'another unit',
      '"price": "$0.50", "title": "per output"',
      '"price": "$0.50", "title": "per view"',
    ],
    [
      'another kind of condition',
      '"type": "equals", "value": "normal"',
      '"type": "not_equals", "value": "normal"',
    ],
    [
      'a price without a number',
      '"title": "Untextured model"',
      '"title": "Untextured model"}, {"criteria": [], "description": "Large models", "prices": [{"metric": "generic_output_count", "price": "Contact us"}]',
    ],
  ])('fails when Replicate shows %s', async (_, from, to) => {
    expect(await after(hunyuan, REPLICATE, from, to)).toEqual([error(/Replicate/)]);
  });

  it('fails when Replicate splits the price of a variant, or adds a price', async () => {
    const page = pages[REPLICATE]!;
    const json = page.slice(page.indexOf('{'), page.lastIndexOf('}') + 1);
    const auditTiers = async (change: (tiers: Array<Record<string, unknown>>) => unknown[]) => {
      const { billingConfig } = JSON.parse(json) as {
        billingConfig: { current_tiers: Array<Record<string, unknown>> };
      };
      const current_tiers = change(billingConfig.current_tiers);
      const changed = page.replace(json, () =>
        JSON.stringify({ billingConfig: { current_tiers } }),
      );
      return (await audit([hunyuan], { [REPLICATE]: changed })).findings;
    };
    expect(await auditTiers((tiers) => [...tiers, ...tiers])).toEqual([]);

    const pbr = (value: string) => ({ title: 'pbr', type: 'equals', value });
    const dearer = [
      { metric: 'generic_output_count', price: '$0.90' },
      { metric: 'unspecified_billing_metric', price: '$0.20' },
    ];
    const split = await auditTiers(([textured, untextured]) => [
      { ...textured, criteria: [...(textured!.criteria as unknown[]), pbr('false')] },
      {
        ...textured,
        criteria: [...(textured!.criteria as unknown[]), pbr('true')],
        prices: dearer,
      },
      untextured,
    ]);
    expect(split).toEqual([expect.objectContaining({ severity: 'error' })]);
    const second = await auditTiers((tiers) => [...tiers, { ...tiers[0], prices: dearer }]);
    expect(second).toEqual([expect.objectContaining({ severity: 'error' })]);
    const other = await auditTiers((tiers) => [
      ...tiers,
      { ...tiers[0], prices: [{ metric: 'image_input_count', price: '$0.05' }] },
    ]);
    expect(other).toEqual([expect.objectContaining({ severity: 'error' })]);
  });

  it('compares the price of a model on BytePlus, and the token price it is billed by', async () => {
    expect(await after(rodin, BYTEPLUS, '$0.399', '$0.42')).toEqual([
      drift('text-to-3d', '$0.399', '$0.42'),
      drift('image-to-3d', '$0.399', '$0.42'),
    ]);
    expect(await after(rodin, BYTEPLUS, '$0.0133 per K tokens', '$0.015 per K tokens')).toEqual([
      expect.objectContaining({ severity: 'drift', message: expect.stringContaining('$0.0133') }),
    ]);
  });

  it('fails when BytePlus has a second price for the model, or none', async () => {
    const row = '|Hitem3D |';
    const second = '|||PBR material model |<br>$0.600<br> |45K tokens per call |\n';
    expect(await after(rodin, BYTEPLUS, row, second + row)).toEqual([error(/hyper3d-gen2-260112/)]);
    expect(await after(rodin, BYTEPLUS, '$0.399', '$0.399 to $0.600')).toEqual([
      error(/hyper3d-gen2-260112/),
    ]);
    expect(await after(rodin, BYTEPLUS, 'hyper3d-gen2-260112', 'hyper3d-gen3')).toEqual([
      error(/hyper3d-gen2-260112/),
    ]);
  });

  it('reports a wrong price in the catalog', async () => {
    const rates = hunyuanPro.rates.map((rate) => ({ ...rate, usdMicros: 360_000 }));
    expect((await audit([{ ...hunyuanPro, rates }])).findings).toEqual([
      expect.objectContaining({ severity: 'drift', catalogValue: '$0.36', liveValue: '$0.38' }),
    ]);
  });

  it.each([
    [trellis, '($0.25) at 512', '($0.35) at 512'],
    [tripo, '$0.20 default', '$0.30 default'],
    [tripo, '20–60 cr', '20–50 cr'],
    [hunyuanPro, '$0.38–$0.83', '$0.38–$0.38'],
    [hunyuan, '+$0.20 PBR', '+$0.30 PBR'],
    [rodin, '$0.399 / 3D model', '$1.197 / 3D model'],
  ])('reports a wrong amount in the text about a price ($id)', async (route, right, wrong) => {
    const { summary } = route.publishedPricing!;
    expect(summary.split(right)).toHaveLength(2);
    const changed = summary.replace(right, () => wrong);
    const { findings } = await audit([
      { ...route, publishedPricing: { ...route.publishedPricing!, summary: changed } },
    ]);
    expect(findings).toEqual([
      expect.objectContaining({ severity: 'drift', catalogValue: changed, liveValue: summary }),
    ]);
  });

  it.each([
    ['|<br>$0.399<br> |', '|<br>$0.399 per second<br> |'],
    ['|<br>$0.399<br> |', '|<br>from $0.399<br> |'],
    ['$0.0133 per K tokens', '$0.0133 per M tokens'],
    ['30K tokens per call × $0.0133', '$0.0133'],
  ])('fails when BytePlus changes %s to %s', async (from, to) => {
    expect(await after(rodin, BYTEPLUS, from, to)).toEqual([error(/hyper3d-gen2-260112/)]);
  });

  it.each([
    ['input', '| Claude Opus 5.6 | $4 /', '$4', '$3', '$4/1M', '$3/1M'],
    [
      'cache write',
      '| $5 / MTok | $8 / MTok | $0.20 / MTok<sup>2</sup> | $20 / MTok |\n| Claude Opus 5.5',
      '$5',
      '$6',
      '$5/1M',
      '$6/1M',
    ],
    ['output', '| $20 / MTok |\n| Claude Opus 5.5', '$20', '$25', '$20/1M', '$25/1M'],
  ])(
    "compares Claude's price for %s with Anthropic's page",
    async (tier, text, from, to, ours, theirs) => {
      expect(await after(opus, ANTHROPIC, text, text.replace(from, to))).toEqual([
        drift(tier, ours, theirs),
      ]);
    },
  );

  it("compares the standard prices of the Astra models with OpenAI's page", async () => {
    const row = '| gpt-6.3-astra | $8.00 | $40.00 | $0.40 |';
    expect(await after(astra, OPENAI, row, row.replace('0.40', '0.80'))).toEqual([
      drift('cache read', '$0.4/1M', '$0.8/1M'),
    ]);
    const changed = pages[OPENAI]!.replace(row, row.replace('8.00', '9.00'));
    expect((await audit([olderAstra], { [OPENAI]: changed })).findings).toEqual([]);
  });

  it('fails when a maker no longer lists the model or one of its prices', async () => {
    expect(
      await after(opus, ANTHROPIC, '| Claude Opus 5.6 | $4 ', '| Claude Opus 6 | $4 '),
    ).toEqual([error(/Claude Opus 5\.6/)]);
    expect(await after(opus, ANTHROPIC, '5m cache writes', '10m cache writes')).toEqual([
      error(/Claude Opus 5\.6/),
    ]);
  });

  it('compares the price of GPU time with the guide that customers read', async () => {
    expect(await after(blender, GUIDE, '$4.00 an hour', '$4.50 an hour')).toEqual([
      drift('GPU hour', '$4.00', '$4.50'),
    ]);
    expect(await after(opus, GUIDE, 'minimum of 60 seconds', 'minimum of 30 seconds')).toEqual([
      drift('shortest charge', '60 seconds', '30 seconds'),
    ]);
    expect(await after(blender, GUIDE, 'GPU time costs', 'A GPU is')).toEqual([error(/GPU/)]);
  });

  it('says which page could not be read, and still compares the other one', async () => {
    const report = await auditCatalogPricing({
      catalog: { ...catalog, routes: [opus, blender] },
      fetchImpl: async (input) =>
        String(input) === GUIDE
          ? new Response(pages[GUIDE])
          : new Response('gone', { status: 404 }),
    });
    expect(report.findings).toEqual([
      expect.objectContaining({ kind: 'fetch-error', routeId: opus.id, sourceUrl: ANTHROPIC }),
    ]);
  });
});
