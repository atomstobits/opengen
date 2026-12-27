import type { Catalog, Operation } from '@media-router/contracts';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import {
  examplesForModelIds,
  exampleSlug,
  findExampleBySlug,
  parseExampleSettings,
  type GalleryExample,
  type ParsedExampleSettings,
} from './example-slug';
import { playgroundExamples } from './playground-example-data';

export {
  examplesForModelIds,
  exampleSlug,
  findExampleBySlug,
  parseExampleSettings,
  type GalleryExample,
  type ParsedExampleSettings,
};

export const starterMedia: GalleryExample[] = Object.entries(playgroundExamples).flatMap(
  ([key, item]) => {
    if (!item?.result) return [];
    const [modelId, operation] = key.split(':') as [string, Operation];
    const { src, thumbnail, publishedAt, kind = 'image' } = item.result;
    return [
      {
        id: key,
        modelId,
        operation,
        kind,
        src,
        ...(thumbnail ? { thumbnail } : {}),
        ...(publishedAt ? { publishedAt } : {}),
        ...(item.license ? { license: item.license } : {}),
        settings: item.settings,
        title: item.title,
        prompt: item.input.prompt,
        ...(item.input.script ? { script: item.input.script } : {}),
        source: item.source,
      },
    ];
  },
);

/**
 * An example of a retired model leaves every list. Only its own page, its model's page and the
 * sitemap ask for it.
 */
export function collectExamples(
  catalog: Catalog,
  extra: readonly GalleryExample[] = [],
  { includeRetired = false } = {},
) {
  const supported = new Set(
    catalog.routes.flatMap((r) =>
      r.status === 'retired' && !includeRetired
        ? []
        : r.operations.map((op) => r.modelId + ':' + op),
    ),
  );
  // IDs identify both React cards and deep links. Check the whole collection
  // before filtering to a single model page so every entry point agrees.
  const seen = new Set<string>();
  const entries = [...extra, ...starterMedia];
  for (const { id } of entries) {
    if (!id.trim()) throw new Error('Gallery examples require a non-empty ID.');
    if (seen.has(id)) throw new Error('Duplicate gallery example ID: ' + id);
    seen.add(id);
  }
  return entries.filter((item) => item.src && supported.has(item.modelId + ':' + item.operation));
}

/**
 * The examples of one series. Those that can no longer be run come last and are named in
 * `closedIds`: after a model retires, this is the only list that still links to their pages.
 */
export function collectSeriesExamples(
  catalog: Catalog,
  modelIds: readonly string[],
  extra: readonly GalleryExample[] = [],
) {
  const open = examplesForModelIds(collectExamples(catalog, extra), modelIds);
  const openIds = new Set(open.map(({ id }) => id));
  const closed = examplesForModelIds(
    collectExamples(catalog, extra, { includeRetired: true }),
    modelIds,
  ).filter(({ id }) => !openIds.has(id));
  return { examples: [...open, ...closed], closedIds: closed.map(({ id }) => id) };
}

export function matchingExamples(
  entries: readonly GalleryExample[],
  modelId: string,
  operation: Operation,
) {
  return entries.filter((item) => item.modelId === modelId && item.operation === operation);
}

export function promptIdeas(
  catalog: Catalog,
  entries: readonly GalleryExample[],
  modelId: string,
  operation: Operation,
) {
  const definition = getGenerationDefinition(modelId, operation);
  if (!definition?.commonArguments.includes('prompt')) return [];
  const models = new Map(catalog.models.map((m) => [m.id, m]));
  return entries.flatMap((example) => {
    const model = models.get(example.modelId);
    const text = example.prompt;
    if (
      !model ||
      model.id === modelId ||
      example.operation !== operation ||
      !text ||
      (definition.promptMaximum && text.length > definition.promptMaximum)
    )
      return [];
    return [{ model, text, example }];
  });
}
