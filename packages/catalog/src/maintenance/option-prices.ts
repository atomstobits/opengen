import {
  CODE_VIDEO_INPUT_TOKEN_LIMIT,
  type GenerateInput,
  type Operation,
} from '@media-router/contracts';
import { formatMicrosUsd } from './format-usd';

/**
 * Reads price tables where one default price is not the whole story: 3D models whose options cost
 * extra, and the token prices of the models that write our Blender scripts.
 *
 * Every function throws when a page does not say what it should, or lists a charge we do not know.
 * A cell has to match as a whole: reading only the first digits of "20.5" would hide a new price.
 */

type Input = GenerateInput['input'];

/** A request, and what it costs according to the provider's page. */
export interface PricedRequest {
  operation: Operation;
  /** The options that differ from a default request, in words for the report. */
  options: string[];
  input: Input;
  usdMicros: number;
}

/** What a provider's page says about a model whose options cost extra. */
export interface OptionPrices {
  requests: PricedRequest[];
  /** What our own text about the price (`publishedPricing.summary`) has to say with these prices. */
  summary: string;
}

interface Extra {
  name: string;
  input: Input;
  usdMicros: number;
}

/** The request on its own, and with every combination of the extras. */
const withExtras = (request: PricedRequest, extras: readonly Extra[]): PricedRequest[] =>
  extras.reduce(
    (requests, extra) => [
      ...requests,
      ...requests.map((other) => ({
        ...other,
        options: [...other.options, extra.name],
        input: { ...other.input, ...extra.input },
        usdMicros: other.usdMicros + extra.usdMicros,
      })),
    ],
    [request],
  );

const image = {
  type: 'image',
  asset: { assetKey: 'inputs/price-check/00000000-0000-4000-8000-000000000001.png' },
} as const;
const oneImage: Input = { references: [image] };
const severalImages: Input = { references: [image, image] };
const customFaceCount: Input = { faceCount: 100_000 };
const noTextures: Input = { texture: false, pbr: false };

interface Table {
  heading: string;
  /** Titles first, then the line below them. */
  rows: string[][];
}

/** Every table on a page, with the heading above it. */
function tablesOn(markdown: string): Table[] {
  const tables: Table[] = [];
  let heading = '';
  let isInTable = false;
  for (const line of markdown.split('\n').map((text) => text.trim())) {
    if (/^#+ /.test(line)) heading = line.replace(/^#+ /, '');
    if (line.startsWith('|')) {
      if (!isInTable) tables.push({ heading, rows: [] });
      const cells = line.split('|').slice(1, -1);
      tables.at(-1)!.rows.push(cells.map((cell) => cell.trim()));
    }
    isInTable = line.startsWith('|');
  }
  return tables;
}

/** A cell of BytePlus's tables without its line breaks, code marks and escapes. */
const plain = (cell: string) => cell.replace(/<br\s*\/?>|[`\\]/g, '').trim();

/** The rows of some tables. Another title can mean another unit, and another column a new charge. */
function rowsBelow(titles: string, tables: readonly Table[]): string[][] {
  return tables.flatMap(({ rows: [head = [], , ...rows] }) => {
    const shown = head.map(plain).join(' | ');
    if (shown !== titles || rows.some((row) => row.length !== head.length)) {
      throw new Error(`A price table has another unit or another column: "${shown}".`);
    }
    return rows;
  });
}

const tablesUnder = (markdown: string, heading: string): Table[] =>
  tablesOn(markdown).filter((table) => table.heading === heading);

/** The credits of each option in one of Runway's tables. It must have one row for each option. */
function runwayOptionCredits<Name extends string>(
  markdown: string,
  heading: string,
  known: Record<Name, string>,
): Record<Name, number> {
  const rows = rowsBelow('Option | Additional credits', tablesUnder(markdown, heading));
  const names = Object.keys(known) as Name[];
  const rowOf = (name: Name) => rows.find(([option]) => option === known[name]);
  const read = names.map(rowOf);
  const stranger = rows.find((row) => !read.includes(row));
  if (stranger) {
    throw new Error(`Runway lists a charge that OpenGen does not know: "${stranger[0]}".`);
  }
  return Object.fromEntries(
    names.map((name) => {
      const cell = rowOf(name)?.[1];
      const credits = cell?.match(/^(\d+(?:\.\d+)?)(?: total, not per image)?$/)?.[1];
      if (!credits) {
        throw new Error(
          `Runway's table "${heading}" has no price for ${known[name]} that we can read: "${cell ?? ''}".`,
        );
      }
      return [name, Number(credits)];
    }),
  ) as Record<Name, number>;
}

/** The lowest and the highest price, as `$0.38–$0.83`. */
const priceRange = (requests: readonly PricedRequest[]): string => {
  const prices = requests.map(({ usdMicros }) => usdMicros);
  return `${formatMicrosUsd(Math.min(...prices))}–${formatMicrosUsd(Math.max(...prices))}`;
};

/** What a 3D model costs on Runway, from `https://docs.dev.runwayml.com/guides/pricing/`. */
export function runway3dPrices(markdown: string, model: string): OptionPrices {
  const credit = markdown.match(/One credit costs \$(\d+(?:\.\d+)?)/)?.[1];
  if (!credit) throw new Error('Runway no longer says what a credit costs.');
  const micros = (credits: number) => Math.round(credits * Number(credit) * 1_000_000);
  /** The different prices of some requests in credits, lowest first. */
  const creditsOf = (requests: readonly PricedRequest[]) =>
    [...new Set(requests.map(({ usdMicros }) => usdMicros / micros(1)))].sort((a, b) => a - b);

  const rows = rowsBelow(
    'Model | Credits per mesh',
    tablesUnder(markdown, '3D generation pricing'),
  ).filter(([name]) => name === `\`${model}\``);
  const cell = rows[0]?.[1];
  if (!cell || rows.length > 1) {
    throw new Error(`Runway's 3D prices do not list ${model} exactly once.`);
  }
  const unreadable = () => new Error(`Runway's price for ${model} has a new form: "${cell}".`);
  /** For what we do not charge: the page has to go on saying that it is free. */
  const expectSentence = (sentence: string) => {
    if (!markdown.includes(sentence)) throw new Error(`Runway no longer says: "${sentence}"`);
  };

  if (model === 'trellis_2') {
    expectSentence(
      "Trellis 2's `textureSize`, `decimationTarget`, and `remesh` settings do not change the price.",
    );
    const sizes = cell.split(', ').map((size) => {
      const match = size.match(/^(\d+(?:\.\d+)?) at `(?:resolution: )?(\d+)`(?: \(default\))?$/);
      if (!match) throw unreadable();
      return { credits: Number(match[1]), resolution: match[2]! };
    });
    const texts = sizes.map(
      ({ credits, resolution }) =>
        `${credits} credits (${formatMicrosUsd(micros(credits))}) at ${resolution}`,
    );
    return {
      requests: sizes.map(({ credits, resolution }) => ({
        operation: 'image-to-3d',
        options: [resolution],
        input: { ...oneImage, resolution },
        usdMicros: micros(credits),
      })),
      summary: `Image-to-3D: ${texts.join(', ')}.`,
    };
  }

  if (model === 'tripo3d_h3_1') {
    expectSentence('Additional reference views do not add charges.');
    const base = cell.match(
      /^(\d+(?:\.\d+)?) for text input or (\d+(?:\.\d+)?) for image input, plus texture and geometry options below$/,
    );
    if (!base) throw unreadable();
    const options = runwayOptionCredits(markdown, 'Tripo H3.1 options', {
      untextured: 'No textures: `texture: false` and `pbr: false`',
      standard: 'Standard textures: `textureQuality: "standard"`',
      detailed: 'Detailed textures: `textureQuality: "detailed"`',
      geometry: 'Detailed geometry: `geometryQuality: "detailed"`',
    });
    const geometry: Extra = {
      name: 'detailed geometry',
      input: { geometryQuality: 'high' },
      usdMicros: micros(options.geometry),
    };
    const requestsFor = (operation: Operation, credits: number) => {
      const input = operation === 'image-to-3d' ? oneImage : {};
      return [
        { name: null, input: {}, credits: options.standard },
        { name: 'no textures', input: noTextures, credits: options.untextured },
        { name: '2K textures', input: { textureResolution: '2048' }, credits: options.detailed },
      ].flatMap((textures) =>
        withExtras(
          {
            operation,
            options: textures.name ? [textures.name] : [],
            input: { ...input, ...(textures.input as Input) },
            usdMicros: micros(credits + textures.credits),
          },
          [geometry],
        ),
      );
    };
    const text = requestsFor('text-to-3d', Number(base[1]));
    const images = requestsFor('image-to-3d', Number(base[2]));
    const describe = (requests: readonly PricedRequest[]) => {
      const { usdMicros } = requests.find(({ options: used }) => used.length === 0)!;
      const credits = creditsOf(requests);
      return `${usdMicros / micros(1)} credits (${formatMicrosUsd(usdMicros)} default; ${credits[0]}–${credits.at(-1)} cr)`;
    };
    return {
      requests: [...text, ...images],
      summary: `Text-to-3D ${describe(text)}; Image-to-3D / Multi-view ${describe(images)}.`,
    };
  }

  if (model === 'hunyuan_3d_3_1_pro') {
    // The table rounds the base price, but Runway adds the options to the exact one.
    const rounded = cell.match(/^(\d+), plus \d+ for each enabled option below$/)?.[1];
    const exact = markdown.match(
      /Charges are summed and rounded up once to a whole credit: the underlying (\d+(?:\.\d+)?)-credit base rounds to \*\*(\d+) credits/,
    );
    if (!rounded || !exact || exact[2] !== rounded) throw unreadable();
    const options = runwayOptionCredits(markdown, 'Hunyuan 3D 3.1 Pro options', {
      pbr: 'PBR materials: `enablePbr: true`',
      images: 'More than one reference image',
      faces: '`faceCount` other than 500,000',
    });
    const extras: Extra[] = [
      { name: 'PBR', input: { pbr: true }, usdMicros: micros(options.pbr) },
      { name: 'custom face count', input: customFaceCount, usdMicros: micros(options.faces) },
    ];
    const usdMicros = micros(Number(exact[1]));
    const requests = [
      ...withExtras({ operation: 'text-to-3d', options: [], input: {}, usdMicros }, extras),
      ...withExtras({ operation: 'image-to-3d', options: [], input: oneImage, usdMicros }, [
        ...extras,
        { name: 'several images', input: severalImages, usdMicros: micros(options.images) },
      ]),
    ].map((request) => ({
      ...request,
      usdMicros: micros(Math.ceil(request.usdMicros / micros(1))),
    }));
    return {
      requests,
      summary: `${rounded} credits (${formatMicrosUsd(micros(Number(rounded)))} base; +${options.pbr} cr each for PBR, multi-view, custom faceCount rounded up once: ${creditsOf(requests).join('/')} cr = ${priceRange(requests)}).`,
    };
  }

  throw new Error(`The price check cannot read Runway's options for ${model} yet.`);
}

interface ReplicateTier {
  criteria?: Array<{ title?: string; type?: string; value?: string }>;
  description?: string;
  prices?: Array<{ price?: string; title?: string; metric?: string; type?: string }>;
}

/** An entry of Replicate's price list in one line, with everything that decides a price. */
const describeReplicateTier = ({ criteria, description, prices }: ReplicateTier): string =>
  [
    (criteria ?? []).map(({ title, type, value }) => `${title} ${type} ${value}`).join(' and '),
    (prices ?? [])
      .map(({ price, title, metric, type }) => `${price} ${title} [${metric}, ${type}]`)
      .join(' + '),
    description,
  ].join(': ');

const REPLICATE_TEXTURED =
  /^model variant equals normal: \$(\d+(?:\.\d+)?) per output \[generic_output_count, per-unit\] \+ \$(\d+(?:\.\d+)?) per unit \[unspecified_billing_metric, per-unit\]: Per textured 3D model, plus \$\2 each for PBR materials or a custom face count$/;
const REPLICATE_UNTEXTURED =
  /^model variant equals geometry: \$(\d+(?:\.\d+)?) per output \[generic_output_count, per-unit\] \+ \$(\d+(?:\.\d+)?) per unit \[unspecified_billing_metric, per-unit\]: Per untextured \(white\) 3D model, plus \$\2 for a custom face count$/;

/** What Hunyuan 3D 3.6 costs on Replicate: a model with or without textures, and units on top. */
export function replicateHunyuan3dPrices(tiers: readonly unknown[]): OptionPrices {
  // The page holds its price list twice.
  const lines = [...new Set(tiers.map((tier) => describeReplicateTier(tier as ReplicateTier)))];
  const read = (known: RegExp) => {
    const amounts = lines.map((line) => line.match(known)).find(Boolean);
    if (!amounts || lines.length !== 2) {
      throw new Error(`Replicate's price list has a new form: ${lines.join(' | ') || 'empty'}`);
    }
    const [usdMicros, unit] = amounts.slice(1).map((usd) => Math.round(Number(usd) * 1_000_000));
    return {
      usdMicros: usdMicros!,
      faces: { name: 'custom face count', input: customFaceCount, usdMicros: unit! },
      pbr: { name: 'PBR', input: { pbr: true }, usdMicros: unit! },
    };
  };
  const textured = read(REPLICATE_TEXTURED);
  const untextured = read(REPLICATE_UNTEXTURED);
  const requests = (['text-to-3d', 'image-to-3d'] as const).flatMap((operation) => {
    const input = operation === 'image-to-3d' ? oneImage : {};
    return [
      ...withExtras({ operation, options: [], input, usdMicros: textured.usdMicros }, [
        textured.pbr,
        textured.faces,
      ]),
      ...withExtras(
        {
          operation,
          options: ['without textures'],
          input: { ...input, ...noTextures },
          usdMicros: untextured.usdMicros,
        },
        [untextured.faces],
      ),
    ];
  });
  const usd = formatMicrosUsd;
  return {
    requests,
    summary: `${usd(textured.usdMicros)} / 3D model Normal default (${usd(untextured.usdMicros)} Geometry; +${usd(textured.pbr.usdMicros)} PBR; +${usd(textured.faces.usdMicros)} custom faceCount; range ${priceRange(requests)}).`,
  };
}

/** What a 3D model costs on BytePlus: one price for all options, billed by its tokens. */
export function bytePlus3dPrices(markdown: string, model: string): OptionPrices {
  const tables = tablesOn(markdown).filter(({ rows }) =>
    rows.some((row) => row.some((cell) => plain(cell) === model)),
  );
  // A row without a model is another price of the model above it.
  let current = '';
  const prices = rowsBelow(
    'Provider | Model ID | Generation mode | Price | Calculation formula',
    tables,
  ).flatMap((row) => {
    const [, id, , price, formula] = row.map(plain);
    current = id || current;
    return current === model ? [{ price: price!, formula: formula! }] : [];
  });
  const [found] = prices;
  if (!found || prices.length > 1) {
    throw new Error(`BytePlus lists ${prices.length} prices for ${model}, and OpenGen knows one.`);
  }
  const usd = found.price.match(/^\$(\d+(?:\.\d+)?)$/)?.[1];
  const tokens = found.formula.match(/^(\d+)K tokens per call × \$(\d+(?:\.\d+)?) per K tokens$/);
  if (!usd || !tokens) {
    throw new Error(
      `BytePlus's price for ${model} has a new form: "${found.price}", "${found.formula}".`,
    );
  }
  const usdMicros = Math.round(Number(usd) * 1_000_000);
  return {
    requests: [
      { operation: 'text-to-3d', options: [], input: {}, usdMicros },
      { operation: 'image-to-3d', options: [], input: oneImage, usdMicros },
    ],
    // OpenGen holds three times the price for HighPack, and then charges for the tokens used.
    summary: `${formatMicrosUsd(usdMicros)} / 3D model (${tokens[1]},000 completion tokens × $${tokens[2]} / 1K; HighPack holds 3x = ${formatMicrosUsd(usdMicros * 3)}).`,
  };
}

/** USD for a million tokens. */
export type TokenPrices = Record<'input' | 'cache read' | 'cache write' | 'output', number>;

/** The tables of Anthropic and OpenAI, and which of their columns have the prices we pass on. */
const TOKEN_TABLES: Array<{
  titles: string;
  columns: Record<keyof TokenPrices, string>;
  /** Whether the longest request that OpenGen sends still has these prices. */
  holdsForLongRequests: (markdown: string, names: readonly string[]) => boolean;
}> = [
  {
    titles:
      'Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens',
    columns: {
      input: 'Base input tokens',
      'cache read': 'Cache hits and refreshes',
      'cache write': '5m cache writes',
      output: 'Output tokens',
    },
    holdsForLongRequests: (markdown, names) => {
      const rule = markdown
        .split('\n')
        .find((line) =>
          line.includes('request is billed at the same per-token rate as a 9k-token request'),
        );
      const exceptions = rule?.match(/\(except ([^)]*)\)/)?.[1] ?? '';
      return rule !== undefined && !names.some((name) => exceptions.includes(name));
    },
  },
  {
    titles:
      'Model | Short context input | Short context output | Short context cached input | Short context 30m write | Short context 12h write | Long context input | Long context output | Long context cached input | Long context 30m write | Long context 12h write',
    columns: {
      input: 'Short context input',
      'cache read': 'Short context cached input',
      'cache write': 'Short context 30m write',
      output: 'Short context output',
    },
    holdsForLongRequests: (markdown) => {
      const limit = markdown.match(
        /use \*\*Short\*\* for requests with up to ([\d,]+) input tokens, including cached input/,
      )?.[1];
      return Number(limit?.replaceAll(',', '')) >= CODE_VIDEO_INPUT_TOKEN_LIMIT;
    },
  },
];

/**
 * The list prices of a model, from the first table that has it. Both makers list their
 * standard prices first, and those for faster or slower answers below.
 */
export function makerTokenPrices(markdown: string, names: readonly string[]): TokenPrices {
  for (const { rows } of tablesOn(markdown)) {
    const known = TOKEN_TABLES.find(({ titles }) => titles === rows[0]!.join(' | '));
    const found = rows.filter(([name]) => names.includes(name!));
    if (found.length === 0 || !known) continue;
    if (found.length > 1) throw new Error(`The page lists ${names[0]} more than once.`);
    if (!known.holdsForLongRequests(markdown, names)) {
      throw new Error(`The prices of ${names[0]} may not hold for long requests.`);
    }
    return Object.fromEntries(
      Object.entries(known.columns).map(([name, title]) => {
        const cell = found[0]![rows[0]!.indexOf(title)];
        const [, usd, unit] =
          cell?.match(/^\$(\d+(?:\.\d+)?)( \/ MTok(?:<sup>\d+<\/sup>)?)?$/) ?? [];
        if (!usd) throw new Error(`Could not read the ${name} price of ${names[0]}: "${cell}".`);
        // Anthropic names the unit in each cell, OpenAI once above its tables.
        if (!unit && !markdown.includes('Prices per 1M tokens.')) {
          throw new Error(`The prices of ${names[0]} may have another unit than 1M tokens.`);
        }
        return [name, Number(usd)];
      }),
    ) as TokenPrices;
  }
  throw new Error(`Could not find the four token prices of ${names[0]}.`);
}

/** What our own guide tells customers about GPU time. */
export function guideGpuPrice(markdown: string): { usdPerHour: number; leastSeconds: number } {
  const match = markdown.match(
    /GPU time costs \**\$(\d+(?:\.\d+)?) an hour\**, billed by the second, with a minimum of (\d+) seconds/,
  );
  if (!match) throw new Error('The guide no longer says what GPU time costs.');
  return { usdPerHour: Number(match[1]), leastSeconds: Number(match[2]) };
}
