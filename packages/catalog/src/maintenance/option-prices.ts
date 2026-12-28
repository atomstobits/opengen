import type { GenerateInput, Operation } from '@media-router/contracts';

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

/** The rows of the first table below a heading. */
function tableBelow(markdown: string, heading: string): string[][] {
  const lines = markdown.split('\n').map((line) => line.trim());
  const start = lines.findIndex(
    (line) => /^#+ /.test(line) && line.replace(/^#+ /, '') === heading,
  );
  const first = start < 0 ? -1 : lines.findIndex((line, at) => at > start && /^[|#]/.test(line));
  const rows: string[][] = [];
  for (let at = first; at >= 0 && lines[at]?.startsWith('|'); at++) {
    rows.push(
      lines[at]!.split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
  }
  return rows.slice(2);
}

/** The credits of each option in one of Runway's tables. It must have one row for each option. */
function runwayOptionCredits<Name extends string>(
  markdown: string,
  heading: string,
  known: Record<Name, string>,
): Record<Name, number> {
  const rows = tableBelow(markdown, heading);
  const names = Object.keys(known) as Name[];
  const rowOf = (name: Name) => rows.find(([option]) => option?.includes(known[name]));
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

/** What a 3D model costs on Runway, from `https://docs.dev.runwayml.com/guides/pricing/`. */
export function runway3dRequests(markdown: string, model: string): PricedRequest[] {
  const credit = markdown.match(/One credit costs \$(\d+(?:\.\d+)?)/)?.[1];
  if (!credit) throw new Error('Runway no longer says what a credit costs.');
  const micros = (credits: number) => Math.round(credits * Number(credit) * 1_000_000);

  const cell = tableBelow(markdown, '3D generation pricing').find(
    ([name]) => name === `\`${model}\``,
  )?.[1];
  if (!cell) throw new Error(`Runway's 3D prices do not list ${model}.`);
  const unreadable = () => new Error(`Runway's price for ${model} has a new form: "${cell}".`);

  if (model === 'trellis_2') {
    return cell.split(', ').map((size) => {
      const match = size.match(/^(\d+(?:\.\d+)?) at `(?:resolution: )?(\d+)`(?: \(default\))?$/);
      if (!match) throw unreadable();
      const [, credits, resolution] = match;
      return {
        operation: 'image-to-3d',
        options: [resolution!],
        input: { ...oneImage, resolution: resolution! },
        usdMicros: micros(Number(credits)),
      };
    });
  }

  if (model === 'tripo3d_h3_1') {
    const base = cell.match(
      /^(\d+(?:\.\d+)?) for text input or (\d+(?:\.\d+)?) for image input, plus texture and geometry options below$/,
    );
    if (!base) throw unreadable();
    const options = runwayOptionCredits(markdown, 'Tripo H3.1 options', {
      untextured: '`texture: false`',
      standard: '`textureQuality: "standard"`',
      detailed: '`textureQuality: "detailed"`',
      geometry: '`geometryQuality: "detailed"`',
    });
    const geometry: Extra = {
      name: 'detailed geometry',
      input: { geometryQuality: 'high' },
      usdMicros: micros(options.geometry),
    };
    return (['text-to-3d', 'image-to-3d'] as const).flatMap((operation, index) => {
      const input = operation === 'image-to-3d' ? oneImage : {};
      const credits = Number(base[index + 1]);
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
    });
  }

  if (model === 'hunyuan_3d_3_1_pro') {
    const base = cell.match(/^(\d+(?:\.\d+)?), plus \d+ for each enabled option below$/);
    if (!base) throw unreadable();
    const options = runwayOptionCredits(markdown, 'Hunyuan 3D 3.1 Pro options', {
      pbr: '`enablePbr: true`',
      images: 'More than one reference image',
      faces: '`faceCount` other than 500,000',
    });
    const extras: Extra[] = [
      { name: 'PBR', input: { pbr: true }, usdMicros: micros(options.pbr) },
      { name: 'custom face count', input: customFaceCount, usdMicros: micros(options.faces) },
    ];
    const usdMicros = micros(Number(base[1]));
    return [
      ...withExtras({ operation: 'text-to-3d', options: [], input: {}, usdMicros }, extras),
      ...withExtras({ operation: 'image-to-3d', options: [], input: oneImage, usdMicros }, [
        ...extras,
        { name: 'several images', input: severalImages, usdMicros: micros(options.images) },
      ]),
    ];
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
export function replicateHunyuan3dRequests(tiers: readonly ReplicateTier[]): PricedRequest[] {
  const priceOf = (variant: string, metric: string) => {
    const tier = tiers.find(
      (item) => item.criteria['model variant'] === variant && item.metric === metric,
    );
    if (!tier) throw new Error(`Replicate's price list has no ${metric} for "${variant}".`);
    return tier;
  };
  const variant = (name: string) => {
    const unit = priceOf(name, 'unspecified_billing_metric');
    // Only the words say how many units an option takes: one, as long as they name the unit price.
    const inWords = [...unit.description.matchAll(/\$(\d+(?:\.\d+)?)/g)].map((match) => match[1]);
    const other = inWords.find((usd) => Number(usd) !== unit.priceUsd);
    if (other || inWords.length === 0) {
      throw new Error(
        `Replicate's price list has $${unit.priceUsd.toFixed(2)} for an option, and its text says ${other ? `$${other}` : 'nothing'}.`,
      );
    }
    return {
      usdMicros: priceOf(name, 'generic_output_count').priceMicros,
      faces: { name: 'custom face count', input: customFaceCount, usdMicros: unit.priceMicros },
      pbr: { name: 'PBR', input: { pbr: true }, usdMicros: unit.priceMicros },
    };
  };
  const textured = variant('normal');
  const untextured = variant('geometry');
  return (['text-to-3d', 'image-to-3d'] as const).flatMap((operation) => {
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
  let columns: Partial<TokenPrices> = {};
  for (const line of markdown.split('\n')) {
    if (!line.trim().startsWith('|')) {
      columns = {};
      continue;
    }
    const cells = line
      .trim()
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells[0] === 'Model') {
      columns = Object.fromEntries(
        Object.entries(TOKEN_COLUMNS)
          .map(([name, title]) => [name, cells.findIndex((cell) => title.test(cell))] as const)
          .filter(([, index]) => index > 0),
      );
    } else if (
      names.includes(cells[0]!) &&
      Object.keys(columns).length === Object.keys(TOKEN_COLUMNS).length
    ) {
      const prices = Object.entries(columns).map(([name, index]) => {
        const usd = cells[index]?.match(
          /^\$(\d+(?:\.\d+)?)(?: \/ MTok(?:<sup>\d+<\/sup>)?)?$/,
        )?.[1];
        if (!usd) {
          throw new Error(`Could not read the ${name} price of ${names[0]}: "${cells[index]}".`);
        }
        return [name, Number(usd)] as const;
      });
      return Object.fromEntries(prices) as TokenPrices;
    }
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
