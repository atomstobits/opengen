import type {
  Model,
  ModelProvider,
  ModelSeries,
  PreviewModelSeries,
} from '@media-router/contracts';

export const DEFAULT_PREVIEW_MEDIA_BASE_URL = 'https://media.opengen.dev';

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

function stripLeadingSlashes(value: string): string {
  let start = 0;
  while (start < value.length && value.charCodeAt(start) === 47) start += 1;
  return value.slice(start);
}

/**
 * Resolves a relative preview media path (e.g. `previews/kling-4.5/v1/...`) against a
 * configured public CDN or local preview base URL.
 */
export function resolvePreviewMediaUrl(
  relativePath: string,
  baseUrl: string = DEFAULT_PREVIEW_MEDIA_BASE_URL,
): string {
  const cleanBase = stripTrailingSlashes(baseUrl.trim()) || DEFAULT_PREVIEW_MEDIA_BASE_URL;
  const cleanPath = stripLeadingSlashes(relativePath.trim());
  return `${cleanBase}/${cleanPath}`;
}

/**
 * Pre-launch preview model showcase registry.
 * Models are removed once their official API routes and tariffs graduate into executable
 * `modelSeries` and `catalog.models` (Kling 4.5 Preview graduated into `kling/kling-4.5` /
 * `kling/kling-4.5-preview` on 2026-12-15).
 */
const rawPreviewModelSeries: Array<Omit<PreviewModelSeries, 'companyId'>> = [];

export const previewModelSeries: PreviewModelSeries[] = rawPreviewModelSeries.map((entry) => ({
  ...entry,
  companyId: entry.providerId,
}));

export function getPreviewModelSeries(id: string): PreviewModelSeries | undefined {
  const normalized = id.trim().toLowerCase();
  return previewModelSeries.find((item) => item.id.toLowerCase() === normalized);
}

export function getModelProviderPreviewSeries(providerId: string): PreviewModelSeries[] {
  const normalized = providerId.trim().toLowerCase();
  return previewModelSeries.filter((item) => item.providerId.toLowerCase() === normalized);
}

/**
 * Validates preview model registry integrity without coupling preview models into executable
 * catalog routes. Enforces unique slugs, valid provider references, zero collision with live
 * series/models, valid featured/category links, and non-empty showcase entries.
 */
export function validatePreviewModels(
  providers: readonly Pick<ModelProvider, 'id'>[],
  liveSeries: readonly Pick<ModelSeries, 'id'>[],
  liveModels: readonly Pick<Model, 'id'>[],
): string[] {
  const errors: string[] = [];
  const providerIds = new Set(providers.map((item) => item.id));
  const liveSeriesIds = new Set(liveSeries.map((item) => item.id));
  const liveModelIds = new Set(liveModels.map((item) => item.id));
  const seenPreviewIds = new Set<string>();

  for (const preview of previewModelSeries) {
    if (!/^[a-z0-9-]+\/[a-z0-9._-]+$/.test(preview.id)) {
      errors.push(`Preview model id "${preview.id}" must follow "<provider>/<slug>" format.`);
    }
    if (seenPreviewIds.has(preview.id)) {
      errors.push(`Duplicate preview model id "${preview.id}".`);
    }
    seenPreviewIds.add(preview.id);

    if (!providerIds.has(preview.providerId)) {
      errors.push(
        `Preview model "${preview.id}" references unknown providerId "${preview.providerId}".`,
      );
    }
    if (!preview.id.startsWith(`${preview.providerId}/`)) {
      errors.push(
        `Preview model "${preview.id}" must share prefix with providerId "${preview.providerId}".`,
      );
    }
    if (liveSeriesIds.has(preview.id)) {
      errors.push(
        `Preview model "${preview.id}" collides with a live executable series in modelSeries. Remove it from previewModelSeries once live.`,
      );
    }
    if (liveModelIds.has(preview.id)) {
      errors.push(
        `Preview model "${preview.id}" collides with an executable model in catalog.models.`,
      );
    }

    for (const relatedId of preview.relatedSeriesIds) {
      if (!liveSeriesIds.has(relatedId)) {
        errors.push(
          `Preview model "${preview.id}" references unknown relatedSeriesId "${relatedId}".`,
        );
      }
    }

    const categoryIds = new Set<string>();
    for (const category of preview.categories) {
      if (categoryIds.has(category.id)) {
        errors.push(`Preview model "${preview.id}" has duplicate category "${category.id}".`);
      }
      categoryIds.add(category.id);
    }

    if (preview.showcase.length === 0) {
      errors.push(`Preview model "${preview.id}" must define at least one showcase clip.`);
    }

    const caseSlugs = new Set<string>();
    for (const clip of preview.showcase) {
      if (caseSlugs.has(clip.slug)) {
        errors.push(`Preview model "${preview.id}" has duplicate showcase slug "${clip.slug}".`);
      }
      caseSlugs.add(clip.slug);
      if (!categoryIds.has(clip.categoryId)) {
        errors.push(
          `Preview model "${preview.id}" clip "${clip.slug}" references unknown category "${clip.categoryId}".`,
        );
      }
      if (!clip.videoPath.startsWith('previews/') || !clip.posterWebpPath.startsWith('previews/')) {
        errors.push(
          `Preview model "${preview.id}" clip "${clip.slug}" media paths must be relative under "previews/".`,
        );
      }
      if (clip.width <= 0 || clip.height <= 0 || clip.durationSec <= 0) {
        errors.push(
          `Preview model "${preview.id}" clip "${clip.slug}" must specify positive width, height, and durationSec.`,
        );
      }
      if (!clip.creator.name.trim()) {
        errors.push(
          `Preview model "${preview.id}" clip "${clip.slug}" must specify creator attribution.`,
        );
      }
    }

    if (!caseSlugs.has(preview.featuredCaseSlug)) {
      errors.push(
        `Preview model "${preview.id}" featuredCaseSlug "${preview.featuredCaseSlug}" does not match any showcase clip.`,
      );
    }
  }

  return errors;
}
