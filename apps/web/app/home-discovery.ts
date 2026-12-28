import { catalog, getSeriesDetail, modelProviders, modelSeries } from '@media-router/catalog';
import { isRetired } from '@media-router/contracts/route-helpers';
import type { Catalog, Model, ModelProvider, ModelSeries } from '@media-router/contracts';
import { latestSeriesSourceCheckDate } from './series-pricing-summary';

export interface SeriesDiscoveryMeta {
  modality: Model['modality'];
  reviewDate: string;
  latestModelDate: string;
  providerCount: number;
  routeCount: number;
}

export interface HomepageProviderChip {
  id: string;
  name: string;
  href: string;
}

const MODALITY_ORDER: readonly Model['modality'][] = ['video', 'image', 'audio', '3d', 'world'];
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const OFFICIAL_PROVIDER_LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  google: 'Google Gemini',
  bfl: 'Black Forest Labs (BFL)',
};

function defaultSeriesDiscoveryMeta(series: ModelSeries): SeriesDiscoveryMeta | null {
  const detail = getSeriesDetail(series.id);
  const models = detail?.models.filter((model) => !isRetired(model)) ?? [];
  if (!detail || models.length === 0) return null;
  const modality = models[0]!.modality;
  const activeRoutes = detail.routes.filter((route) => route.status !== 'retired');
  const reviewDate = latestSeriesSourceCheckDate(models, activeRoutes) ?? '';
  const latestModelDate =
    models
      .map((model) => model.source.checkedAt)
      .filter((date) => ISO_DATE_RE.test(date))
      .sort()
      .at(-1) ?? '';
  return {
    modality,
    reviewDate,
    latestModelDate,
    providerCount: detail.providers.length,
    routeCount: activeRoutes.length,
  };
}

const isPricedByUsage = (series: ModelSeries): boolean =>
  getSeriesDetail(series.id)?.routes.some((route) => route.operations.includes('code-to-video')) ??
  false;

interface RankedSeries {
  series: ModelSeries;
  meta: SeriesDiscoveryMeta;
}

function compareRankedSeries(a: RankedSeries, b: RankedSeries): number {
  return (
    b.meta.reviewDate.localeCompare(a.meta.reviewDate) ||
    b.meta.latestModelDate.localeCompare(a.meta.latestModelDate) ||
    b.meta.providerCount - a.meta.providerCount ||
    b.meta.routeCount - a.meta.routeCount ||
    a.series.id.localeCompare(b.series.id)
  );
}

/**
 * Returns model series ordered deterministically by catalog review recency, model release date,
 * provider coverage, and stable series ID.
 */
export function selectLatestModelSeries(
  seriesList: readonly ModelSeries[] = modelSeries,
  options?: {
    limit?: number;
    getMetadata?: (series: ModelSeries) => SeriesDiscoveryMeta | null;
  },
): ModelSeries[] {
  const resolveMeta = options?.getMetadata ?? defaultSeriesDiscoveryMeta;
  const ranked: RankedSeries[] = [];
  for (const series of seriesList) {
    const meta = resolveMeta(series);
    if (meta) ranked.push({ series, meta });
  }
  ranked.sort(compareRankedSeries);
  const limit = options?.limit;
  return (typeof limit === 'number' ? ranked.slice(0, Math.max(0, limit)) : ranked).map(
    (entry) => entry.series,
  );
}

/**
 * Deterministically selects featured homepage series covering video, image, audio, 3D, and world
 * ordered by model launch date, preferring distinct creators within each modality so newly
 * launched flagship series surface automatically on `/`. The day of the last price check only
 * breaks ties: checking the prices of older models must not push a newer one off the page.
 * The cards compare prices per unit, so a series that is priced by its usage has no place here.
 */
export function selectHomepageFeaturedSeries(
  seriesList: readonly ModelSeries[] = modelSeries,
  options?: {
    count?: number;
    getMetadata?: (series: ModelSeries) => SeriesDiscoveryMeta | null;
  },
): ModelSeries[] {
  const count = options?.count ?? 6;
  if (count <= 0) return [];
  const resolveMeta = options?.getMetadata ?? defaultSeriesDiscoveryMeta;

  const buckets = new Map<Model['modality'], RankedSeries[]>();
  for (const modality of MODALITY_ORDER) buckets.set(modality, []);

  for (const series of seriesList) {
    const meta = resolveMeta(series);
    if (!meta || isPricedByUsage(series)) continue;
    buckets.get(meta.modality)?.push({ series, meta });
  }
  for (const bucket of buckets.values()) {
    bucket.sort(
      (a, b) =>
        b.meta.latestModelDate.localeCompare(a.meta.latestModelDate) || compareRankedSeries(a, b),
    );
  }

  const selected: ModelSeries[] = [];
  const selectedIds = new Set<string>();
  const seenProvidersByModality = new Map<Model['modality'], Set<string>>();
  for (const modality of MODALITY_ORDER) seenProvidersByModality.set(modality, new Set());

  while (selected.length < count) {
    let addedInRound = false;
    for (const modality of MODALITY_ORDER) {
      if (selected.length >= count) break;
      const bucket = buckets.get(modality) ?? [];
      const seenProviders = seenProvidersByModality.get(modality)!;
      const pick =
        bucket.find(
          (entry) =>
            !selectedIds.has(entry.series.id) && !seenProviders.has(entry.series.providerId),
        ) ?? bucket.find((entry) => !selectedIds.has(entry.series.id));
      if (!pick) continue;
      selected.push(pick.series);
      selectedIds.add(pick.series.id);
      seenProviders.add(pick.series.providerId);
      addedInRound = true;
    }
    if (!addedInRound) break;
  }

  return selected;
}

/**
 * Dynamically derives official direct provider chips (linking to `/<provider>`) and
 * multi-model aggregator chips (linking to `/models`) from the live catalog so newly
 * onboarded providers automatically receive homepage crawl links without manual edits.
 */
export function buildHomepageProviderChips(options?: {
  catalogData?: Pick<Catalog, 'providers' | 'deployments' | 'models' | 'routes'>;
  providers?: readonly ModelProvider[];
  seriesList?: readonly ModelSeries[];
}): {
  official: HomepageProviderChip[];
  aggregators: HomepageProviderChip[];
} {
  const catalogData = options?.catalogData ?? catalog;
  const providers = options?.providers ?? modelProviders;
  const seriesList = options?.seriesList ?? modelSeries;

  const deploymentsById = new Map(
    catalogData.deployments.map((deployment) => [deployment.id, deployment]),
  );
  const modelsById = new Map(catalogData.models.map((model) => [model.id, model]));
  const activeRoutes = catalogData.routes.filter((route) => route.status !== 'retired');

  const aggregatorIds = new Set<string>();
  const officialServingProviders = new Map<string, { id: string; name: string }>();
  const aggregators: HomepageProviderChip[] = [];

  for (const servingProvider of catalogData.providers) {
    const routes = activeRoutes.filter(
      (route) => deploymentsById.get(route.deploymentId)?.providerId === servingProvider.id,
    );
    if (routes.length === 0) continue;
    const ownModelCount = new Set(
      routes
        .filter((route) =>
          modelsById.get(route.modelId)?.authorProviderIds.includes(servingProvider.id),
        )
        .map((route) => route.modelId),
    ).size;
    const thirdPartyModelCount = new Set(
      routes
        .filter((route) => {
          const model = modelsById.get(route.modelId);
          return model ? !model.authorProviderIds.includes(servingProvider.id) : false;
        })
        .map((route) => route.modelId),
    ).size;
    if (thirdPartyModelCount > ownModelCount) {
      aggregatorIds.add(servingProvider.id);
      aggregators.push({
        id: servingProvider.id,
        name: servingProvider.name,
        href: '/models',
      });
    } else {
      officialServingProviders.set(servingProvider.id, {
        id: servingProvider.id,
        name: servingProvider.name,
      });
    }
  }

  const official: HomepageProviderChip[] = [];
  const seenOfficialHubs = new Set<string>();

  for (const modelProvider of providers) {
    if (modelProvider.parentProviderId) continue;
    const providerSeries = seriesList.filter((series) => {
      if (series.providerId === modelProvider.id) return true;
      const seriesOwner = providers.find((item) => item.id === series.providerId);
      return seriesOwner?.parentProviderId === modelProvider.id;
    });
    const officialServingId = providerSeries
      .flatMap((series) => series.modelIds)
      .flatMap((modelId) => modelsById.get(modelId)?.authorProviderIds ?? [])
      .find((authorId) => !aggregatorIds.has(authorId) && officialServingProviders.has(authorId));
    if (!officialServingId || seenOfficialHubs.has(modelProvider.id)) continue;
    seenOfficialHubs.add(modelProvider.id);
    const serving = officialServingProviders.get(officialServingId)!;
    official.push({
      id: modelProvider.id,
      name: OFFICIAL_PROVIDER_LABEL_OVERRIDES[modelProvider.id] ?? serving.name,
      href: `/${modelProvider.id}`,
    });
  }

  return { official, aggregators };
}
