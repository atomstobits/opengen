/**
 * Reads the price of one 3D model from the pricing sentence on a fal model page.
 *
 * fal bills most 3D models in its own "units" or "credits" ($0.02 each, for example) and says what
 * a model costs only in a sentence: "Your request will cost $1.30 per generation with textures, or
 * $0.50 for geometry only. 8k textures add $0.10." The unit price alone is never a model's price.
 */

export interface LabelledPrice {
  /** The words fal puts next to the price, such as "for geometry only". */
  label: string;
  usdMicros: number;
}

export interface FalModelPrices {
  /** What a model costs when a customer names no option: with textures, where fal tells them apart. */
  defaultMicros: number;
  /** Whole prices, in the order of the sentence. */
  choices: LabelledPrice[];
  /** Amounts that come on top of a choice. */
  extras: LabelledPrice[];
}

export interface ListedPriceMismatch {
  kind: 'different' | 'not-named';
  catalog: string;
  live: string | null;
}

const PRICE = /(\+\s*)?\$(\d+(?:\.\d+)?)/g;
const ADDS = /\b(?:adds?|additional|extra)\b/i;
const FAL_BILLING_UNIT = /\b(?:units?|credits?|tokens?)\b/i;
const PER_MODEL = /^per\s+(?:[\w-]+\s+)?(?:generation|request|model|mesh|output)\b/i;
const NO_TEXTURES = /\bwithout\b|\buntextured\b|\bno textures?\b|\bgeometry only\b/i;

const plain = (sentence: string) =>
  sentence
    .replace(/&#36;|\\\$/g, '$')
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** The words of one clause, without the punctuation and joining words around it. */
const labelOf = (text: string) =>
  text
    .replace(/^[\s,;.(]+/, '')
    .replace(/^(?:and|or)\s+/i, '')
    .split(/[,;)]|\bplus\b/)[0]!
    .replace(/[\s.(]+$/, '')
    .replace(/\s*\b(?:and|or)$/i, '')
    .trim();

/** The last clause before a price, for "Ultra geometry adds $0.20" and "textures cost $0.80". */
const lastClause = (text: string) => text.replace(/^[\s,;.)]*(?:(?:and|or)\s+)?/i, '').trim();

/** Returns `null` when the sentence does not say what one model costs. Never guesses. */
export function extractFalModelPrices(sentence: string): FalModelPrices | null {
  const choices: LabelledPrice[] = [];
  const extras: LabelledPrice[] = [];

  for (const part of plain(sentence).split(/(?<=[.!])\s+/)) {
    const prices = [...part.matchAll(PRICE)];
    let previousEnd = 0;
    for (const [index, price] of prices.entries()) {
      const end = price.index + price[0].length;
      const before = part.slice(previousEnd, price.index);
      const after = labelOf(part.slice(end, prices[index + 1]?.index ?? part.length));
      const usdMicros = Math.round(Number(price[2]) * 1_000_000);
      previousEnd = end;

      if (price[1] || ADDS.test(part.slice(0, price.index))) {
        const adding = before.match(/^(.*?)\b(each\s+)?adds?\b/i);
        const labels = adding?.[2]
          ? lastClause(adding[1]!).split(/,\s*(?:and\s+)?|\s+and\s+/)
          : [adding ? lastClause(adding[1]!) : after];
        for (const label of labels) extras.push({ label: label.trim(), usdMicros });
        continue;
      }
      if (FAL_BILLING_UNIT.test(part) || (/^per\b/i.test(after) && !PER_MODEL.test(after))) {
        return null;
      }
      choices.push({ label: after || lastClause(before), usdMicros });
    }
  }

  const textured = choices.find(
    (choice) => /\btextures?\b/i.test(choice.label) && !NO_TEXTURES.test(choice.label),
  );
  const standard = textured ?? choices[0];
  return standard ? { defaultMicros: standard.usdMicros, choices, extras } : null;
}

/** The price of one size, such as 1024 in "$0.30 for 1024p resolution". */
export const falPriceForSize = (prices: FalModelPrices, size: string): number | undefined =>
  prices.choices.find((choice) =>
    choice.label
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .some((word) => word === size.toLowerCase() || word === `${size.toLowerCase()}p`),
  )?.usdMicros;

/** Every total that a choice and any of its extras can add up to. */
const possibleTotals = ({ choices, extras }: FalModelPrices) =>
  choices.flatMap((choice) =>
    extras.reduce(
      (totals, extra) => [...totals, ...totals.map((total) => total + extra.usdMicros)],
      [choice.usdMicros],
    ),
  );

const SMALL_WORDS = new Set(['with', 'for', 'the', 'and', 'each', 'per', 'high', 'when', 'if']);
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !SMALL_WORDS.has(word))
    .map((word) => word.replace(/s$/, ''));

/**
 * Compares each price in the catalog's text with the sentences on fal's pages, one per operation:
 * a plain price must be a choice, or a choice with some extras; "+$0.10" must be the extra that
 * shares a word with it on every page that names one.
 */
export function compareListedPrices(
  catalogText: string,
  pages: readonly FalModelPrices[],
  format: (usdMicros: number) => string,
): { checked: number; mismatches: ListedPriceMismatch[] } {
  const mismatches: ListedPriceMismatch[] = [];
  const same = (a: number, b: number) => Math.abs(a - b) <= 2;
  const totals = pages.flatMap(possibleTotals);
  const figures = [...catalogText.matchAll(PRICE)];

  for (const [index, figure] of figures.entries()) {
    const usdMicros = Math.round(Number(figure[2]) * 1_000_000);
    if (!figure[1]) {
      if (totals.some((total) => same(total, usdMicros))) continue;
      const choices = pages.flatMap((page) => page.choices.map((choice) => choice.usdMicros));
      mismatches.push({
        kind: 'different',
        catalog: format(usdMicros),
        live: [...new Set(choices)]
          .sort((a, b) => a - b)
          .map(format)
          .join(', '),
      });
      continue;
    }
    const previous = figures[index - 1];
    const before = catalogText.slice(
      previous ? previous.index + previous[0].length : 0,
      figure.index,
    );
    const after = catalogText
      .slice(figure.index + figure[0].length)
      .split(/[,;)=$]|\.(?:\s|$)/)[0]!;
    const words = wordsOf(after).length
      ? wordsOf(after)
      : wordsOf(before.split(/[,;(:=]|\.\s/).at(-1)!);
    const named = pages
      .map((page) =>
        page.extras.filter((extra) => wordsOf(extra.label).some((word) => words.includes(word))),
      )
      .filter((extras) => extras.length > 0);
    const changed = named.find((extras) => !extras.some((e) => same(e.usdMicros, usdMicros)));
    if (changed) {
      mismatches.push({
        kind: 'different',
        catalog: `+${format(usdMicros)}`,
        live: `+${format(changed[0]!.usdMicros)}`,
      });
    } else if (named.length === 0) {
      mismatches.push({ kind: 'not-named', catalog: `+${format(usdMicros)}`, live: null });
    }
  }
  return { checked: figures.length, mismatches };
}
