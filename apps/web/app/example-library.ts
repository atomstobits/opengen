import type { Catalog, Operation } from '@media-router/contracts';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import { playgroundExamples } from './playground-example';

// Display fields only. Keep request settings, workspace handles and private inputs separate.
export interface GalleryExample {
  id: string;
  modelId: string;
  operation: Operation;
  title: string;
  kind: 'video' | 'image' | 'audio';
  src: string;
  thumbnail?: string;
  /** Optional silent, lower-bandwidth video for the model-page grid only. */
  preview?: string;
  portrait?: boolean;
  waveform?: string;
  settings: string;
  prompt?: string;
  source?: { label: string; url: string };
}

export const starterMedia: GalleryExample[] = Object.entries(playgroundExamples).flatMap(
  ([key, item]) => {
    if (!item?.result) return [];
    const [modelId, operation] = key.split(':') as [string, Operation];
    const { src, kind = 'image' } = item.result;
    return [
      {
        id: key,
        modelId,
        operation,
        kind,
        src,
        settings: item.settings,
        title: item.title,
        prompt: item.input.prompt,
        source: item.source,
      },
    ];
  },
);

export function collectExamples(catalog: Catalog, extra: readonly GalleryExample[] = []) {
  const supported = new Set(
    catalog.routes.flatMap((r) =>
      r.status === 'retired' ? [] : r.operations.map((op) => r.modelId + ':' + op),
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
