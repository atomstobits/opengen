import { catalog as defaultCatalog, getSeries } from '@media-router/catalog';
import type { Catalog } from '@media-router/contracts';
import { webEdition } from '@opengen/web-edition';
import {
  collectExamples,
  examplesForModelIds,
  exampleSlug,
  findExampleBySlug,
  matchingExamples,
  parseExampleSettings,
  promptIdeas,
  starterMedia,
  type GalleryExample,
  type ParsedExampleSettings,
} from './example-library-core';

export {
  collectExamples,
  examplesForModelIds,
  exampleSlug,
  findExampleBySlug,
  matchingExamples,
  parseExampleSettings,
  promptIdeas,
  starterMedia,
  type GalleryExample,
  type ParsedExampleSettings,
};

/**
 * Returns all curated first-party examples synchronously from the active web edition
 * (plus verified OSS starter media), filtered against active catalog routes.
 * Strictly first-party curated showcase data — never user-generated outputs.
 */
export function getCuratedExamplesSync(sourceCatalog: Catalog = defaultCatalog): GalleryExample[] {
  const editionExamples = webEdition.getGalleryExamplesSync?.() ?? [];
  return collectExamples(sourceCatalog, editionExamples);
}

/**
 * Resolves a curated first-party example by its deterministic URL slug.
 */
export function findCuratedExampleBySlug(
  slug: string,
  sourceCatalog: Catalog = defaultCatalog,
): GalleryExample | undefined {
  return findExampleBySlug(getCuratedExamplesSync(sourceCatalog), slug);
}

/**
 * Returns curated first-party examples belonging to a model series (by canonical series ID).
 */
export function curatedExamplesForSeries(
  seriesId: string,
  sourceCatalog: Catalog = defaultCatalog,
): GalleryExample[] {
  const series = getSeries(seriesId);
  if (!series) return [];
  return examplesForModelIds(getCuratedExamplesSync(sourceCatalog), series.modelIds);
}
