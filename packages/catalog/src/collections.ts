import { generationOperations, getGenerationDefinition } from '@media-router/contracts/generation';
import { unreleasedOperations } from '@media-router/contracts';
import type {
  Catalog,
  CatalogCollectionDetail,
  CatalogCollectionSummary,
  GenerationDefinition,
  Model,
  ModelSeries,
  Operation,
} from '@media-router/contracts';
import { catalog as defaultCatalog } from './data';
import { withRoutePrivacyDisclosure } from './privacy';
import { selectModelRoutes } from './route-order';
import { getSeriesForModel } from './series';

interface CollectionDefinition {
  slug: string;
  name: string;
  description: string;
  criteria: string;
  matches: (model: Model) => boolean;
  /** Set when the collection is about certain operations: the model needs at least one of them. */
  matchesOperation?: (definition: GenerationDefinition) => boolean;
}

const FAST_VARIANT_TOKEN = /(?:^|[-/])(flash|klein|lite|turbo|highspeed)(?:$|[-/])/i;

const collectionDefinitions: readonly CollectionDefinition[] = [
  {
    slug: 'fast-image',
    name: 'Fast & Lite Image',
    description:
      'Image models explicitly designated by their authors as Flash, Klein, Lite, Turbo, or Highspeed variants.',
    criteria:
      'modality === "image" and exact variant ID carries a Flash, Klein, Lite, Turbo, or Highspeed designation.',
    matches: (model) => model.modality === 'image' && FAST_VARIANT_TOKEN.test(model.id),
  },
  {
    slug: 'image-editing',
    name: 'Image Editing',
    description:
      'Image models with a registered image-edit operation for reference-conditioned edits and variations.',
    criteria: 'Documented image-edit operation in the canonical generation registry.',
    matches: (model) => model.modality === 'image',
    matchesOperation: (def) => def.operation === 'image-edit',
  },
  {
    slug: 'image-utilities',
    name: 'Upscaling & Cutouts',
    description:
      'Specialized image transformation models for upscaling and transparent background removal.',
    criteria:
      'Documented image-upscale or background-remove operation in the canonical generation registry.',
    matches: (model) => model.modality === 'image',
    matchesOperation: (def) =>
      def.operation === 'image-upscale' || def.operation === 'background-remove',
  },
  {
    slug: 'text-to-video',
    name: 'Text to Video',
    description: 'Video models supporting direct text-to-video generation across regional routes.',
    criteria: 'Documented text-to-video operation in the canonical generation registry.',
    matches: (model) => model.modality === 'video',
    matchesOperation: (def) => def.operation === 'text-to-video',
  },
  {
    slug: 'image-to-video',
    name: 'Image to Video',
    description:
      'Video models supporting first-frame, last-frame, or keyframe image-to-video conditioning.',
    criteria: 'Documented image-to-video operation in the canonical generation registry.',
    matches: (model) => model.modality === 'video',
    matchesOperation: (def) => def.operation === 'image-to-video',
  },
  {
    slug: 'audio-enabled-video',
    name: 'Audio-Enabled Video',
    description:
      'Video models with documented switchable or always-on synchronized native audio generation.',
    criteria:
      'modality === "video" and capabilities.audio is "switchable" or "always-on" in the canonical generation registry.',
    matches: (model) => model.modality === 'video',
    matchesOperation: (def) =>
      def.capabilities.audio === 'switchable' || def.capabilities.audio === 'always-on',
  },
  {
    slug: 'reference-consistent-video',
    name: 'Reference-Consistent Video',
    description:
      'Video models supporting reference-to-video conditioning with subject, image, video, audio, or element references.',
    criteria: 'Documented reference-to-video operation in the canonical generation registry.',
    matches: (model) => model.modality === 'video',
    matchesOperation: (def) => def.operation === 'reference-to-video',
  },
  {
    slug: 'text-to-audio',
    name: 'Text to Audio',
    description: 'Generate music, ambience, sound effects and dialogue from a written prompt.',
    criteria: 'Documented text-to-audio operation in the canonical generation registry.',
    matches: (model) => model.modality === 'audio',
    matchesOperation: (def) => def.operation === 'text-to-audio',
  },
  {
    slug: 'text-to-speech',
    name: 'Text to Speech',
    description: 'Audio speech synthesis models supporting the text-to-speech operation.',
    criteria: 'Documented text-to-speech operation in the canonical generation registry.',
    matches: (model) => model.modality === 'audio',
    matchesOperation: (def) => def.operation === 'text-to-speech',
  },
  ...(unreleasedOperations.includes('code-to-video')
    ? [
        {
          slug: 'code-to-video',
          name: 'Code to Video',
          description:
            'Models that write a Blender scene from your description, and your own script, rendered on a GPU.',
          criteria: 'Documented code-to-video operation in the canonical generation registry.',
          matches: (model: Model) => model.modality === 'video',
          matchesOperation: (def: GenerationDefinition) => def.operation === 'code-to-video',
        },
      ]
    : []),
  {
    slug: '3d-generation',
    name: '3D Generation & Rigging',
    description:
      '3D asset models supporting text-to-3D, single/multi-view image-to-3D, 3D mesh retexturing, or automated rigging with verified .glb output.',
    criteria: 'modality === "3d" in the canonical catalog.',
    matches: (model) => model.modality === '3d',
  },
  {
    slug: 'world-models',
    name: 'Interactive World Models',
    description:
      'Real-time interactive streaming world models executed via stateful /v1/world-sessions with bounded per-second managed holds.',
    criteria:
      'modality === "world" and documented world-session operation in the canonical generation registry.',
    matches: (model) => model.modality === 'world',
    matchesOperation: (def) => def.operation === 'world-session',
  },
  {
    slug: 'open-weights',
    name: 'Open Weights',
    description:
      'Exact catalog variants published with open weights. Each variant retains its own license and commercial terms.',
    criteria: 'model.openness === "open-weights" in the canonical catalog.',
    matches: (model) => model.openness === 'open-weights',
  },
];

function modelDefinitionsFor(modelId: string): GenerationDefinition[] {
  return generationOperations.flatMap((operation) => {
    const def = getGenerationDefinition(modelId, operation);
    return def ? [def] : [];
  });
}

function summarize(
  definition: CollectionDefinition,
  sourceCatalog: Pick<Catalog, 'models'>,
): CatalogCollectionSummary {
  const matched = sourceCatalog.models.filter(
    (model) =>
      definition.matches(model) &&
      (!definition.matchesOperation ||
        modelDefinitionsFor(model.id).some(definition.matchesOperation)),
  );
  const modalities = [...new Set(matched.map((model) => model.modality))];
  return {
    slug: definition.slug,
    name: definition.name,
    description: definition.description,
    criteria: definition.criteria,
    modalities,
    modelCount: matched.length,
    modelIds: matched.map((model) => model.id),
  };
}

/** Lists all curated factual catalog collections derived from live catalog metadata. */
export function listCollections(
  sourceCatalog: Pick<Catalog, 'models'> = defaultCatalog,
): CatalogCollectionSummary[] {
  return collectionDefinitions.map((definition) => summarize(definition, sourceCatalog));
}

/** Returns summary metadata for one collection slug, or undefined when unknown. */
export function getCollection(
  slug: string,
  sourceCatalog: Pick<Catalog, 'models'> = defaultCatalog,
): CatalogCollectionSummary | undefined {
  const definition = collectionDefinitions.find((item) => item.slug === slug);
  return definition ? summarize(definition, sourceCatalog) : undefined;
}

/** How alike two slugs are, from 0 to 1, by the pairs of letters they share. */
function likeness(a: string, b: string): number {
  const pairs = (value: string) =>
    Array.from({ length: Math.max(0, value.length - 1) }, (_, index) =>
      value.slice(index, index + 2),
    );
  const rest = pairs(b);
  const total = pairs(a).length + rest.length;
  let shared = 0;
  for (const pair of pairs(a)) {
    const index = rest.indexOf(pair);
    if (index < 0) continue;
    rest.splice(index, 1);
    shared += 1;
  }
  return total ? (2 * shared) / total : 0;
}

/**
 * The error for a slug that names no collection, with every valid slug, the closest first. The name
 * of an operation is closest to the collection that shares most models with that operation.
 */
export function collectionNotFound(slug: string) {
  const operation = generationOperations.find((item) => item === slug);
  const wanted = defaultCatalog.models.filter(
    ({ id }) => operation && getGenerationDefinition(id, operation),
  );
  const closeness = (item: CollectionDefinition) => {
    if (!operation) return likeness(slug.toLowerCase(), item.slug);
    const { modelIds } = summarize(item, defaultCatalog);
    const both = wanted.filter(({ id }) => modelIds.includes(id)).length;
    return both / (wanted.length + modelIds.length - both);
  };
  const collections = collectionDefinitions
    .map((item) => ({ slug: item.slug, closeness: closeness(item) }))
    .sort((a, b) => b.closeness - a.closeness)
    .map((item) => item.slug);
  const name = /^[a-z0-9-]{1,80}$/i.test(slug) ? `Collection "${slug}"` : 'This collection';
  return {
    error: {
      code: 'collection_not_found',
      message: `${name} was not found.${operation ? ` It is an operation, so search for models with operation="${operation}" instead.` : ''} Collections, closest first: ${collections.join(', ')}.`,
      collections,
    },
  };
}

/** The operations of one model that a collection is about, or all of them when it is not. */
export function collectionOperations(slug: string, modelId: string): Operation[] {
  const about = collectionDefinitions.find((item) => item.slug === slug)?.matchesOperation;
  return modelDefinitionsFor(modelId)
    .filter((definition) => !about || about(definition))
    .map((definition) => definition.operation);
}

/** Returns full collection detail (models, series, and privacy-disclosed routes) for one slug. */
export function getCollectionDetail(
  slug: string,
  sourceCatalog: Pick<Catalog, 'models' | 'deployments' | 'routes'> = defaultCatalog,
): CatalogCollectionDetail | undefined {
  const summary = getCollection(slug, sourceCatalog);
  if (!summary) return undefined;
  const idSet = new Set(summary.modelIds);
  const models = sourceCatalog.models.filter((model) => idSet.has(model.id));
  const seriesById = new Map<string, ModelSeries>();
  for (const model of models) {
    const series = getSeriesForModel(model.id);
    if (series && !seriesById.has(series.id)) seriesById.set(series.id, series);
  }
  const routes = models.flatMap((model) =>
    selectModelRoutes(model.id, sourceCatalog).map((route) =>
      withRoutePrivacyDisclosure(route, sourceCatalog),
    ),
  );
  return {
    ...summary,
    models,
    series: [...seriesById.values()],
    routes,
  };
}

export function validateCollectionsCatalog(
  sourceCatalog: Pick<Catalog, 'models'> = defaultCatalog,
): string[] {
  const errors: string[] = [];
  const slugs = new Set<string>();
  const modelIds = new Set(sourceCatalog.models.map((model) => model.id));
  for (const definition of collectionDefinitions) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(definition.slug)) {
      errors.push(`Invalid collection slug ${definition.slug}`);
    }
    if (slugs.has(definition.slug)) {
      errors.push(`Duplicate collection slug ${definition.slug}`);
    }
    slugs.add(definition.slug);
    if (!definition.name.trim() || !definition.description.trim() || !definition.criteria.trim()) {
      errors.push(`Collection ${definition.slug} is missing required factual metadata`);
    }
    const summary = summarize(definition, sourceCatalog);
    if (!summary.modelIds.length) {
      errors.push(`Collection ${definition.slug} matched zero catalog models`);
    }
    for (const id of summary.modelIds) {
      if (!modelIds.has(id)) {
        errors.push(`Collection ${definition.slug} references unknown model ${id}`);
      }
    }
  }
  return errors;
}
