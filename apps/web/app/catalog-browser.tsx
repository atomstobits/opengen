'use client';

import { useMemo } from 'react';
import type { Catalog, CatalogCollectionSummary } from '@media-router/contracts';
import { buildPrecomputedModelsCatalog } from './catalog-slice';
import { ModelsCatalogView, type CatalogModalityFilter } from './models-catalog-view';

export function ModelsCatalog({
  catalog,
  collections: collectionsProp,
  initialQuery = '',
  initialModality = 'all',
  initialRegion = 'all',
  initialCollection = 'all',
}: {
  catalog: Catalog;
  collections?: readonly CatalogCollectionSummary[];
  initialQuery?: string;
  initialModality?: CatalogModalityFilter;
  initialRegion?: string;
  initialCollection?: string;
}) {
  const precomputed = useMemo(
    () => buildPrecomputedModelsCatalog(catalog, collectionsProp),
    [catalog, collectionsProp],
  );
  return (
    <ModelsCatalogView
      entries={precomputed.entries}
      collections={precomputed.collections}
      regions={precomputed.regions}
      initialQuery={initialQuery}
      initialModality={initialModality}
      initialRegion={initialRegion}
      initialCollection={initialCollection}
    />
  );
}
