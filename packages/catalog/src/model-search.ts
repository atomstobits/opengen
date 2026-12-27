import {
  isRetired,
  type CatalogSearchFilters,
  type Model,
  type Operation,
  type Source,
} from '@media-router/contracts';
import { generationOperations, getGenerationDefinition } from '@media-router/contracts/generation';
import { catalog } from './data';
import { findRetiredModel, listRoutePricing, modelLifecycleNotice, searchCatalog } from './index';
import { sortByStartingPrice, type RouteDiscount } from './starting-prices';
import { describeUnsoldModel, findUnsoldModel } from './unsold-models';

export interface ModelSuggestion {
  /**
   * `replacement`: use these for the model you asked for, which is retired or not sold here.
   * `alternatives`: other models for the same work or with a similar name. `outside-filters`:
   * matches that the filters leave out.
   */
  kind: 'replacement' | 'alternatives' | 'outside-filters';
  message: string;
  source?: Source;
  models: Model[];
  /** The filters that say which work a price in the suggestion is for. */
  filters: CatalogSearchFilters;
}

export interface ModelSearchResult {
  models: Model[];
  /** The filters asked for, with what the plain words mean, such as an operation. */
  filters: CatalogSearchFilters;
  /** How plain words were read. Set only when the search is not for a name in the catalog. */
  note?: string;
  /** What to use instead when nothing matches. These are never matches. */
  suggestion?: ModelSuggestion;
}

const suggestionLimit = 5;

const priceWords =
  /^(cheap|cheaper|cheapest|affordable|inexpensive|budget|price|prices|pricing|cost|costs)$/;
const fastWords = /^(fast|faster|fastest|quick|quickest|speed)$/;
const rankWords = /^(best|better|top|good|great|popular|recommended|latest|newest|new)$/;
const fillerWords =
  /^(a|an|the|for|with|of|in|on|to|and|or|by|from|me|my|i|is|are|does|what|which|how|much|all|any|find|show|list|get|need|want|use|please|ai|api|apis|model|models|generator|generators|generation|generate|generating|maker|make|create|creator|creating|online|tool|tools|text|under|lab|labs)$/;
const variantWords = /^(pro|max|plus|ultra|mini|master|preview|standard)$/;
const fastModel = /(?:^|[-/])(fast|flash|klein|lite|turbo|highspeed)(?:$|[-/])/;
const mediaToText = / (speech|voice|audio|video|image) to text | transcri\w* /;

/** Other ways to say an operation. Its own name, such as "image to video", needs no entry. */
const operationWords: Partial<Record<Operation, readonly string[]>> = {
  'text-to-image': ['images', 'image', 'pictures', 'picture', 'photos', 'photo', 't2i'],
  'image-edit': [
    'image to image',
    'img to img',
    'image editing',
    'image editor',
    'photo editing',
    'photo editor',
    'edit images',
    'edit image',
  ],
  'image-upscale': ['image upscaler', 'image upscaling', 'upscaler', 'upscaling', 'upscale'],
  'background-remove': ['remove background', 'background removal', 'background remover'],
  'text-to-video': ['videos', 'video', 'clips', 'clip', 't2v'],
  'image-to-video': ['photo to video', 'picture to video', 'animate image', 'img to video', 'i2v'],
  'video-edit': ['video to video', 'video editing', 'video editor', 'edit video'],
  'code-to-video': ['blender', '3d animation', 'motion graphics', 'script to video'],
  'text-to-audio': ['music', 'songs', 'song'],
  'text-to-speech': ['speech', 'voices', 'voice', 'voiceover', 'narration', 'tts'],
};
const operationPhrases = generationOperations
  .flatMap((operation) =>
    [operation.replaceAll('-', ' '), ...(operationWords[operation] ?? [])].map((phrase) => ({
      phrase: ` ${phrase} `,
      operation,
    })),
  )
  // The longest phrase first, so "image to video" is not read as "image".
  .sort((a, b) => b.phrase.length - a.phrase.length);

const operationWordSet = new Set(operationPhrases.flatMap(({ phrase }) => phrase.split(' ')));

const wordsOf = (value: string) => value.toLowerCase().match(/[\p{L}\p{N}]+(?:\.\p{N}+)*/gu) ?? [];

/** What a search asks for once the plain words are taken out of it. */
function readWords(query: string) {
  const spelledOut = query
    .replace(/\$\s*[\d.]+/g, ' ')
    .replace(/\b(text|image|img|video)2(?=[a-z])/gi, '$1 to ')
    .replace(/\b(low|lowest)[- ](?=cost|price)/gi, ' ');
  let text = ` ${wordsOf(spelledOut).join(' ')} `;
  const toText = mediaToText.test(text);
  const operation = operationPhrases.find(({ phrase }) => text.includes(phrase));
  if (operation) text = text.replace(operation.phrase, ' ');
  const audio = !operation && / (audio|sounds?) /.test(text);
  if (audio) text = text.replace(/ (audio|sounds?) /, ' ');
  const words = text.split(' ').filter(Boolean);
  const plain = [priceWords, fastWords, rankWords, fillerWords, /^free$/];
  return {
    /** Every word that has no plain meaning. It should be part of a name. */
    names: words.filter((word) => !plain.some((group) => group.test(word))),
    operation: operation?.operation,
    audio,
    byPrice: words.some((word) => priceWords.test(word)),
    fast: words.some((word) => fastWords.test(word)),
    ranked: words.some((word) => rankWords.test(word)),
    free: words.includes('free'),
    toText,
    understood: words.length > 0 || Boolean(operation) || audio,
  };
}

const nameWords = (model: Model) => [
  ...wordsOf([model.id, model.name, model.creator, model.familyId, ...model.aliases].join(' ')),
  // Such as "low-latency", but not the "video" of "video-dubbing", which is an operation.
  ...wordsOf((model.audioCapabilities ?? []).join(' ')).filter(
    (word) => !operationWordSet.has(word),
  ),
  // "nanobanana"
  wordsOf(model.name).join(''),
];

/** Whether a model has each of these words in a name. A 2 finds 2 and 2.5, but not 1.2. */
function hasNames(model: Model, names: readonly string[]): boolean {
  const own = nameWords(model);
  return names.every((name) =>
    own.some(
      (word) =>
        word === name ||
        word.startsWith(`${name}.`) ||
        (/^[a-z]{3,}$/.test(name) && word.startsWith(name)),
    ),
  );
}

const searchNames = (names: readonly string[], filters: CatalogSearchFilters): Model[] =>
  searchCatalog('', filters).filter((model) => hasNames(model, names));

/** The models that share most of a name once its version is left out, so "Kling 2.6" finds Kling. */
function searchFamily(names: readonly string[], filters: CatalogSearchFilters): Model[] {
  const family = names
    // "kling3" is Kling, but "h3" is a whole name.
    .map((name) => name.replace(/^([a-z]{3,})\.?\d.*$/, '$1'))
    .filter(
      (name) =>
        /^(?!v\d)[a-z]./.test(name) && !operationWordSet.has(name) && !variantWords.test(name),
    );
  const scored = searchCatalog('', filters).map((model) => {
    const own = nameWords(model);
    return { model, shared: family.filter((name) => own.includes(name)).length };
  });
  const most = Math.max(1, ...scored.map(({ shared }) => shared));
  return scored.filter(({ shared }) => shared === most).map(({ model }) => model);
}

/** Models that do this work on a route within the filters: the same maker first, then one of each. */
function alternatives(
  operation: Operation,
  maker: string | undefined,
  filters: CatalogSearchFilters,
) {
  const about = { ...filters, operation: filters.operation ?? operation };
  const offered = new Set(
    listRoutePricing({ operation: about.operation }, catalog)
      .filter((route) => route.status !== 'retired')
      .map((route) => route.modelId),
  );
  const models = searchCatalog('', about).filter(
    (model) => !model.lifecycle && offered.has(model.id),
  );
  const makers = new Set([maker]);
  const others = models.filter(({ creator }) => !makers.has(creator) && makers.add(creator));
  return {
    models: [...models.filter(({ creator }) => creator === maker).slice(0, 3), ...others].slice(
      0,
      suggestionLimit,
    ),
    filters: about,
  };
}

const nothingFits = 'No model for this work fits these filters.';

/** What to use in place of a model, within the filters when something there fits them. */
function replacement(
  facts: string,
  replacedBy: readonly string[],
  source: Source,
  filters: CatalogSearchFilters,
  operation: Operation | undefined,
): ModelSuggestion {
  const among = (models: readonly Model[]) =>
    replacedBy.flatMap((id) => models.filter((model) => model.id === id));
  const fitting = among(searchCatalog('', filters));
  const within = fitting.length ? filters : {};
  const about = within.operation ?? operation;
  return {
    kind: 'replacement',
    message: fitting.length
      ? facts
      : `${facts} ${replacedBy.length > 1 ? 'They do' : 'It does'} not fit these filters.`,
    source,
    models: fitting.length ? fitting : among(catalog.models),
    filters: { ...within, ...(about ? { operation: about } : {}) },
  };
}

function retiredReplacement(
  model: Model,
  filters: CatalogSearchFilters,
  asked: ReturnType<typeof readWords>,
): ModelSuggestion {
  const { replacements = [], source } = model.lifecycle!;
  const operation =
    asked.operation && getGenerationDefinition(model.id, asked.operation)
      ? asked.operation
      : undefined;
  return replacement(modelLifecycleNotice(model), replacements, source, filters, operation);
}

function suggest(
  query: string,
  filters: CatalogSearchFilters,
  asked: ReturnType<typeof readWords>,
  about: CatalogSearchFilters,
  discounts: readonly RouteDiscount[],
): ModelSuggestion {
  const unfiltered = searchCatalog(query);
  if (unfiltered.length)
    return {
      kind: 'outside-filters',
      message:
        'Some models match these words, but not with these filters. These are matches without the filters.',
      models: unfiltered.slice(0, suggestionLimit),
      filters: {},
    };

  const unsold = findUnsoldModel(query);
  if (unsold) {
    const facts = describeUnsoldModel(unsold);
    if (!unsold.replacedBy) {
      const other = alternatives(unsold.operation, unsold.maker, filters);
      return {
        kind: 'alternatives',
        message: `${facts} ${
          other.models.length
            ? `These are other models for ${other.filters.operation}, not the same model.`
            : nothingFits
        }`,
        source: unsold.source,
        ...other,
      };
    }
    return replacement(facts, unsold.replacedBy, unsold.source, filters, unsold.operation);
  }

  if (asked.toText)
    return {
      kind: 'alternatives',
      message: 'OpenGen has no models that turn media into text.',
      models: [],
      filters,
    };

  const retired =
    asked.names.length &&
    !(asked.free && searchNames(asked.names, about).length) &&
    catalog.models.find(
      (model) =>
        isRetired(model) &&
        (!asked.audio || model.modality === 'audio') &&
        hasNames(model, asked.names) &&
        (!asked.operation || getGenerationDefinition(model.id, asked.operation)),
    );
  if (retired) return retiredReplacement(retired, filters, asked);

  if (asked.free) {
    const priced = asked.names.length ? searchNames(asked.names, about) : searchCatalog('', about);
    const cheapest = sortByStartingPrice(priced, about, discounts);
    if (cheapest.length)
      return {
        kind: 'alternatives',
        message:
          'No free offer covers this search. These are not free, but have the lowest starting prices for it.',
        models: cheapest.slice(0, suggestionLimit),
        filters: about,
      };
  }

  for (const within of [about, filters]) {
    const related = searchFamily(asked.names, within);
    if (related.length)
      return {
        kind: 'alternatives',
        message:
          'No model matches all these words. These match some of them and are different models.',
        models: related.slice(0, suggestionLimit),
        filters: within,
      };
  }

  if (asked.operation) {
    const other = alternatives(asked.operation, undefined, filters);
    return {
      kind: 'alternatives',
      message: `No model matches all these words. ${
        other.models.length ? `These are models for ${other.filters.operation}.` : nothingFits
      }`,
      ...other,
    };
  }
  return {
    kind: 'alternatives',
    message:
      'No name here is close to these words. Search for a model or maker name, such as "kling", or for a kind of work, such as "cheap video".',
    models: [],
    filters,
  };
}

/**
 * Searches the catalog as `searchCatalog` does. When that finds nothing, it reads plain words such
 * as "cheap video" as filters and an order. When nothing matches even then, it says what to use
 * instead. REST and MCP both answer with this.
 */
export function findCatalogModels(
  query = '',
  filters: CatalogSearchFilters = {},
  { sort, discounts = [] }: { sort?: 'price'; discounts?: readonly RouteDiscount[] } = {},
): ModelSearchResult {
  // Asked for by its full name, a retired model is the answer, not the newer ones that share it.
  const retired = findRetiredModel(query);
  if (retired)
    return {
      models: [],
      filters,
      suggestion: retiredReplacement(retired, filters, readWords(query)),
    };
  const direct = searchCatalog(query, filters);
  if (direct.length || !query.trim())
    return {
      models: sort === 'price' ? sortByStartingPrice(direct, filters, discounts) : direct,
      filters,
    };

  const asked = readWords(query);
  // These filters already say which work is meant, so a word adds only the kind of media.
  const narrowed =
    filters.operation ?? filters.inputRole ?? filters.capability ?? filters.collection;
  const modality = asked.audio
    ? 'audio'
    : catalog.models.find(
        ({ id }) => asked.operation && getGenerationDefinition(id, asked.operation),
      )?.modality;
  const about: CatalogSearchFilters = {
    ...(asked.operation && !narrowed ? { operation: asked.operation } : modality && { modality }),
    ...filters,
  };

  const named =
    !asked.understood || asked.free || asked.toText || findUnsoldModel(query)
      ? []
      : searchNames(asked.names, about);
  if (!named.length)
    return { models: [], filters, suggestion: suggest(query, filters, asked, about, discounts) };

  const called = asked.fast ? named.filter(({ id }) => fastModel.test(id)) : [];
  const found = called.length ? called : named;
  const byPrice = asked.byPrice || sort === 'price';
  const work = about.operation
    ? ` for operation ${about.operation}`
    : about.modality
      ? ` for modality ${about.modality}`
      : asked.names.length
        ? ''
        : ' for every model';
  return {
    models: byPrice ? sortByStartingPrice(found, about, discounts) : found,
    filters: about,
    note: [
      `Read as a search${asked.names.length ? ` for "${asked.names.join(' ')}"` : ''}${work}${byPrice ? ', lowest starting price first. Each unit has its own group, and prices can be for different resolutions' : ''}.`,
      ...(called.length
        ? [
            'These are the models that their makers call Fast, Flash, Klein, Lite, Turbo or Highspeed. OpenGen does not compare speed.',
          ]
        : asked.fast
          ? ['OpenGen does not compare speed.']
          : []),
      ...(asked.ranked ? ['OpenGen does not rank models by quality or age.'] : []),
    ].join(' '),
  };
}

/** The parts of an answer that REST returns beside its list. */
export function searchHelp({ note, suggestion }: ModelSearchResult) {
  if (!suggestion) return note ? { note } : {};
  const { kind, message, source, models } = suggestion;
  return { suggestion: { kind, message, ...(source ? { source } : {}), models } };
}
