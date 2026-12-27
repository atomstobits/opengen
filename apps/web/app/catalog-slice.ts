import { listCollections, seriesHref } from '@media-router/catalog';
import { lifecycleLabel } from '@media-router/contracts/route-helpers';
import type { Catalog, CatalogCollectionSummary, Model, Route } from '@media-router/contracts';
import { buildCatalogModelEntries, describeEndpointRegions } from './model-groups';
import { withExpectedCosts } from '@media-router/catalog/expected-costs';
import { formatDisclosedRegion, isDisclosedRegion, regionNames } from './route-identity';
import { summarizeVariantCardPricing, type CardPricingSummary } from './route-pricing-comparison';

export interface PrecomputedCatalogRegionBucket {
  routeCount: number;
  disclosedRegions: string[];
  hasGlobal: boolean;
  regionText: string | null;
  pricing: CardPricingSummary;
}

export interface PrecomputedCatalogModelEntry {
  model: {
    id: string;
    familyId: string;
    name: string;
    creator: string;
    modality: Model['modality'];
    openness: Model['openness'];
    description: string;
    sourceUrl: string;
    /** Set when the maker is withdrawing the model. */
    lifecycleLabel?: string;
  };
  href?: string;
  series?: {
    id: string;
    name: string;
    description: string;
    modelIds: string[];
  };
  provider?: {
    id: string;
    name: string;
  };
  regions: string[];
  search: string;
  byRegion: Record<string, PrecomputedCatalogRegionBucket>;
}

export interface PrecomputedModelsCatalog {
  entries: PrecomputedCatalogModelEntry[];
  collections: CatalogCollectionSummary[];
  regions: string[];
}

/**
 * Slices the global catalog down to the exact models, routes, deployments, and providers
 * required by one model series page, avoiding full-catalog RSC Flight serialization.
 */
export function sliceCatalogForModels(
  sourceCatalog: Catalog,
  models: readonly Model[],
  routes: readonly Route[],
): Catalog {
  const deploymentIds = new Set(routes.map((route) => route.deploymentId));
  const deployments = sourceCatalog.deployments.filter((deployment) =>
    deploymentIds.has(deployment.id),
  );
  const providerIds = new Set(deployments.map((deployment) => deployment.providerId));
  const providers = sourceCatalog.providers.filter((provider) => providerIds.has(provider.id));
  return {
    providers,
    deployments,
    models: [...models],
    routes: withExpectedCosts(routes),
  };
}

function buildRegionBucket(
  model: Model,
  matchingRoutes: readonly Route[],
  matchingDeployments: Catalog['deployments'],
  sourceCatalog: Catalog,
): PrecomputedCatalogRegionBucket {
  const disclosedRegions = [
    ...new Set(
      matchingDeployments
        .map((deployment) => deployment.endpointRegion)
        .filter((region) => isDisclosedRegion(region) && region !== 'global')
        .map((region) => formatDisclosedRegion(region) ?? region),
    ),
  ].sort();
  const hasGlobal = matchingDeployments.some(
    (deployment) => deployment.endpointRegion === 'global',
  );
  return {
    routeCount: matchingRoutes.length,
    disclosedRegions,
    hasGlobal,
    regionText: describeEndpointRegions(matchingRoutes.length, matchingDeployments),
    pricing: summarizeVariantCardPricing(model, withExpectedCosts(matchingRoutes), sourceCatalog),
  };
}

function isFilterableRegion(region: string | null | undefined): region is string {
  return isDisclosedRegion(region) && region.trim().toLowerCase() !== 'all';
}

/**
 * Precomputes lightweight card entries, search text, and per-region pricing summaries on the server
 * for `/models`, eliminating full-catalog RSC serialization and keeping `@media-router/catalog`
 * data out of the `/models` client bundle.
 */
export function buildPrecomputedModelsCatalog(
  sourceCatalog: Catalog,
  collections: readonly CatalogCollectionSummary[] = listCollections(sourceCatalog),
): PrecomputedModelsCatalog {
  const rawEntries = buildCatalogModelEntries(sourceCatalog, regionNames);
  // Regions with the same name, such as two in the US, are one choice: the first stands for both.
  const regionByName = new Map<string, string>();
  for (const { endpointRegion } of sourceCatalog.deployments)
    if (isFilterableRegion(endpointRegion)) {
      const name = formatDisclosedRegion(endpointRegion) ?? endpointRegion;
      if (!regionByName.has(name)) regionByName.set(name, endpointRegion);
    }
  const filterRegion = ({ endpointRegion }: Catalog['deployments'][number]) =>
    isFilterableRegion(endpointRegion)
      ? regionByName.get(formatDisclosedRegion(endpointRegion) ?? endpointRegion)
      : undefined;
  const regions = [...regionByName]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, region]) => region);

  const entries: PrecomputedCatalogModelEntry[] = rawEntries.map((entry) => {
    const entryRegions = [
      ...new Set(entry.deployments.map(filterRegion).filter((region) => region !== undefined)),
    ];
    const byRegion: Record<string, PrecomputedCatalogRegionBucket> = {
      all: buildRegionBucket(entry.model, entry.routes, entry.deployments, sourceCatalog),
    };
    for (const region of entryRegions) {
      const matchingDeployments = entry.deployments.filter(
        (deployment) => filterRegion(deployment) === region,
      );
      const matchingDeploymentIds = new Set(matchingDeployments.map((item) => item.id));
      const matchingRoutes = entry.routes.filter((route) =>
        matchingDeploymentIds.has(route.deploymentId),
      );
      byRegion[region] = buildRegionBucket(
        entry.model,
        matchingRoutes,
        matchingDeployments,
        sourceCatalog,
      );
    }

    const href = seriesHref(entry.model.id);
    return {
      model: {
        id: entry.model.id,
        familyId: entry.model.familyId,
        name: entry.model.name,
        creator: entry.model.creator,
        modality: entry.model.modality,
        openness: entry.model.openness,
        description: entry.model.description,
        sourceUrl: entry.model.source.url,
        ...(entry.model.lifecycle ? { lifecycleLabel: lifecycleLabel(entry.model.lifecycle) } : {}),
      },
      ...(href ? { href } : {}),
      ...(entry.series
        ? {
            series: {
              id: entry.series.id,
              name: entry.series.name,
              description: entry.series.description,
              modelIds: [...entry.series.modelIds],
            },
          }
        : {}),
      ...(entry.provider
        ? {
            provider: {
              id: entry.provider.id,
              name: entry.provider.name,
            },
          }
        : {}),
      regions: entryRegions,
      search: entry.search,
      byRegion,
    };
  });

  return {
    entries,
    collections: [...collections],
    regions,
  };
}
