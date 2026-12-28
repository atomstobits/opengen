import type { GenerateInput, Operation } from '@media-router/contracts';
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

/** Every table on a page, with the heading above it and its rows of cells, titles first. */
function tablesOn(markdown: string): Array<{ heading: string; rows: string[][] }> {
  const tables: Array<{ heading: string; rows: string[][] }> = [];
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

/** The rows of the first table below a heading, without its titles. */
const tableBelow = (markdown: string, heading: string): string[][] =>
  tablesOn(markdown)
    .find((table) => table.heading === heading)
    ?.rows.slice(2) ?? [];

/** The credits of each option in one of Runway's tables. It must have one row for each option. */
function runwayOptionCredits<Name extends string>(
  markdown: string,
  heading: string,
  known: Record<Name, string>,
): Record<Name, number> {
  const rows = tableBelow(markdown, heading);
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

  const rows = tableBelow(markdown, '3D generation pricing').filter(
    ([name]) => name === `\`${model}\``,
  );
  const cell = rows[0]?.[1];
  if (!cell || rows.length > 1) {
    throw new Error(`Runway's 3D prices do not list ${model} exactly once.`);
  }
  const unreadable = () => new Error(`Runway's price for ${model} has a new form: "${cell}".`);

  if (model === 'trellis_2') {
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
    const base = cell.match(/^(\d+(?:\.\d+)?), plus \d+ for each enabled option below$/);
    if (!base) throw unreadable();
    const options = runwayOptionCredits(markdown, 'Hunyuan 3D 3.1 Pro options', {
      pbr: 'PBR materials: `enablePbr: true`',
      images: 'More than one reference image',
      faces: '`faceCount` other than 500,000',
    });
    const extras: Extra[] = [
      { name: 'PBR', input: { pbr: true }, usdMicros: micros(options.pbr) },
      { name: 'custom face count', input: customFaceCount, usdMicros: micros(options.faces) },
    ];
    const usdMicros = micros(Number(base[1]));
    const requests = [
      ...withExtras({ operation: 'text-to-3d', options: [], input: {}, usdMicros }, extras),
      ...withExtras({ operation: 'image-to-3d', options: [], input: oneImage, usdMicros }, [
        ...extras,
        { name: 'several images', input: severalImages, usdMicros: micros(options.images) },
      ]),
    ];
    return {
      requests,
      summary: `${base[1]} credits (${formatMicrosUsd(usdMicros)} base; +${options.pbr} cr each for PBR, multi-view, custom faceCount rounded up once: ${creditsOf(requests).join('/')} cr = ${priceRange(requests)}).`,
    };
  }

  throw new Error(`The price check cannot read Runway's options for ${model} yet.`);
}

interface ReplicateTier {
  criteria: Record<string, string>;
  description: string;
  metric: string;
  priceUsd: number;
  priceMicros: number;
}

/** What Hunyuan 3D 3.6 costs on Replicate: a model with or without textures, and units on top. */
export function replicateHunyuan3dPrices(tiers: readonly ReplicateTier[]): OptionPrices {
  // The page holds its price list twice.
  const prices = [...new Map(tiers.map((tier) => [JSON.stringify(tier), tier])).values()];
  if (prices.length !== 4) {
    throw new Error(`Replicate has ${prices.length} prices for this model, and OpenGen knows 4.`);
  }
  const priceOf = (variant: string, metric: string) => {
    const criteria = JSON.stringify({ 'model variant': variant });
    const tier = prices.find(
      (item) => JSON.stringify(item.criteria) === criteria && item.metric === metric,
    );
    if (!tier) throw new Error(`Replicate's price list has no ${metric} for "${variant}" alone.`);
    return tier;
  };
  // Only the words say which options cost a unit, so they have to be the ones we know.
  const variant = (name: string, before: string, after: string) => {
    const unit = priceOf(name, 'unspecified_billing_metric');
    const words = unit.description.match(/^(.*)\$(\d+(?:\.\d+)?)(.*)$/);
    if (words?.[1] !== before || Number(words[2]) !== unit.priceUsd || words[3] !== after) {
      throw new Error(
        `Replicate's price list has ${unit.priceUsd} USD for an option, and new words for it: "${unit.description}".`,
      );
    }
    return {
      usdMicros: priceOf(name, 'generic_output_count').priceMicros,
      faces: { name: 'custom face count', input: customFaceCount, usdMicros: unit.priceMicros },
      pbr: { name: 'PBR', input: { pbr: true }, usdMicros: unit.priceMicros },
    };
  };
  const textured = variant(
    'normal',
    'Per textured 3D model, plus ',
    ' each for PBR materials or a custom face count',
  );
  const untextured = variant(
    'geometry',
    'Per untextured (white) 3D model, plus ',
    ' for a custom face count',
  );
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
  const plain = (cell: string) => cell.replace(/<br\s*\/?>|[`\\]/g, '').trim();
  const prices = tablesOn(markdown).flatMap(({ rows: [titles, , ...rows] }) => {
    const names = titles!.map(plain);
    const [id, price, formula] = ['Model ID', 'Price', 'Calculation formula'].map((title) =>
      names.indexOf(title),
    ) as [number, number, number];
    if (id < 0 || price < 0 || formula < 0) return [];
    // A row without a model is another price of the model above it.
    let current = '';
    return rows.flatMap((row) => {
      const cells = row.map(plain);
      current = cells[id] || current;
      return current === model ? [{ price: cells[price]!, formula: cells[formula]! }] : [];
    });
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

/** How Anthropic and OpenAI name the columns with the prices we pass on. */
const TOKEN_COLUMNS: Record<keyof TokenPrices, RegExp> = {
  input: /^(?:base|short context) input(?: tokens)?$/i,
  'cache read': /^(?:cache hits and refreshes|short context cached input)$/i,
  'cache write': /^(?:5m cache writes|short context 30m write)$/i,
  output: /^(?:output tokens|short context output)$/i,
};

/**
 * The list prices of a model, from the first table that has them all. Both makers list their
 * standard prices first, and those for faster or slower answers below.
 */
export function makerTokenPrices(markdown: string, names: readonly string[]): TokenPrices {
  for (const { rows } of tablesOn(markdown)) {
    const columns = Object.entries(TOKEN_COLUMNS).map(
      ([name, title]) => [name, rows[0]!.findIndex((cell) => title.test(cell))] as const,
    );
    const found = rows.filter(([name]) => names.includes(name!));
    if (found.length === 0 || columns.some(([, index]) => index < 0)) continue;
    if (found.length > 1) throw new Error(`The page lists ${names[0]} more than once.`);
    return Object.fromEntries(
      columns.map(([name, index]) => {
        const cell = found[0]![index];
        const usd = cell?.match(/^\$(\d+(?:\.\d+)?)(?: \/ MTok(?:<sup>\d+<\/sup>)?)?$/)?.[1];
        if (!usd) throw new Error(`Could not read the ${name} price of ${names[0]}: "${cell}".`);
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
