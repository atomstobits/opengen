import { catalog as defaultCatalog, getSeries } from '@media-router/catalog';
import type { Catalog } from '@media-router/contracts';
import { webEdition } from '@opengen/web-edition';
import {
  collectExamples,
  collectSeriesExamples,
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
  collectSeriesExamples,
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
 * Loads raw curated first-party examples from the active web edition across both sync and async
 * hooks, preferring `getGalleryExamplesSync` when defined and falling back to `getGalleryExamples`.
 */
export async function getEditionGalleryExamples(): Promise<readonly GalleryExample[]> {
  if (webEdition.getGalleryExamplesSync) return webEdition.getGalleryExamplesSync();
  return (await webEdition.getGalleryExamples?.()) ?? [];
}

/**
 * Returns all curated first-party examples synchronously from the active web edition
 * (`getGalleryExamplesSync`) plus verified OSS starter media, filtered against active catalog routes.
 * Used by synchronous surfaces (`sitemap()` and `proxy()` Markdown twins).
 * Strictly first-party curated showcase data — never user-generated outputs.
 */
export function getCuratedExamplesSync(
  sourceCatalog: Catalog = defaultCatalog,
  options?: { includeRetired?: boolean },
): GalleryExample[] {
  const editionExamples = webEdition.getGalleryExamplesSync?.() ?? [];
  return collectExamples(sourceCatalog, editionExamples, options);
}

/**
 * Returns all curated first-party examples asynchronously from the active web edition
 * (supporting both `getGalleryExamplesSync` and legacy async `getGalleryExamples`) plus verified
 * OSS starter media, filtered against active catalog routes.
 * Strictly first-party curated showcase data — never user-generated outputs.
 */
export async function getCuratedExamples(
  sourceCatalog: Catalog = defaultCatalog,
  options?: { includeRetired?: boolean },
): Promise<GalleryExample[]> {
  return collectExamples(sourceCatalog, await getEditionGalleryExamples(), options);
}

/**
 * Resolves a curated first-party example synchronously by its deterministic URL slug. An example
 * keeps its page when its model retires, although it leaves the lists.
 */
export function findCuratedExampleBySlug(
  slug: string,
  sourceCatalog: Catalog = defaultCatalog,
): GalleryExample | undefined {
  return findExampleBySlug(getCuratedExamplesSync(sourceCatalog, { includeRetired: true }), slug);
}

/**
 * Resolves a curated first-party example asynchronously across both sync and async edition hooks.
 */
export async function findCuratedExampleBySlugAsync(
  slug: string,
  sourceCatalog: Catalog = defaultCatalog,
): Promise<GalleryExample | undefined> {
  return findExampleBySlug(await getCuratedExamples(sourceCatalog, { includeRetired: true }), slug);
}

/**
 * Returns curated first-party examples belonging to a model series (by canonical series ID), with
 * those of a retired model last.
 */
export function curatedExamplesForSeries(
  seriesId: string,
  sourceCatalog: Catalog = defaultCatalog,
): GalleryExample[] {
  const series = getSeries(seriesId);
  if (!series) return [];
  const editionExamples = webEdition.getGalleryExamplesSync?.() ?? [];
  return collectSeriesExamples(sourceCatalog, series.modelIds, editionExamples).examples;
}
