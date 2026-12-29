'use client';

import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { CatalogCollectionSummary, Model } from '@media-router/contracts';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
import { ProviderIcon } from './brand-icons';
import { CardPricing } from './card-pricing';
import type { PrecomputedCatalogModelEntry, PrecomputedCatalogRegionBucket } from './catalog-slice';
import { PreviewModelCards, type PreviewModelCardItem } from './preview-model-cards';
import { formatDisclosedRegion, isDisclosedRegion } from './route-identity';
import { aggregateCardPricingSummaries } from './route-pricing-comparison';
import { Icon } from './ui';
import previewStyles from './preview-model-page.module.css';

function routeCountLabel(count: number, region: string): string {
  if (region === 'all') return count === 1 ? 'provider route' : 'provider routes';
  return count === 1 ? 'matching route' : 'matching routes';
}

export function modalityLabel(modality: Model['modality']): string {
  if (modality === 'video') return 'Video';
  if (modality === 'audio') return 'Audio';
  if (modality === '3d') return '3D';
  if (modality === 'world') return 'World';
  return 'Image';
}

export type CatalogModalityFilter = 'all' | Model['modality'];

export function parseCatalogModalityParam(param: string | null): CatalogModalityFilter {
  if (
    param === 'image' ||
    param === 'video' ||
    param === 'audio' ||
    param === '3d' ||
    param === 'world'
  ) {
    return param;
  }
  return 'all';
}

function modelProviderIconId(modelId: string, providerId?: string): string {
  return providerId ?? modelId.split('/')[0] ?? '';
}

function variantGridColumns(count: number): 1 | 2 | 3 {
  if (count <= 1) return 1;
  if (count === 2 || count === 4) return 2;
  return 3;
}

function combineRegionText(
  routesCount: number,
  buckets: readonly PrecomputedCatalogRegionBucket[],
): string | null {
  if (routesCount === 0) return 'No hosted routes listed';
  const disclosedRegions = [
    ...new Set(buckets.flatMap((bucket) => bucket.disclosedRegions)),
  ].sort();
  if (disclosedRegions.length > 0) {
    return `${disclosedRegions.length === 1 ? 'Endpoint' : 'Endpoints'}: ${disclosedRegions.join(', ')}`;
  }
  if (buckets.some((bucket) => bucket.hasGlobal)) {
    return 'Global endpoint';
  }
  return null;
}

interface PrecomputedSeriesGroup {
  id: string;
  name: string;
  description: string;
  href?: string;
  provider?: { id: string; name: string };
  modality: Model['modality'];
  entries: PrecomputedCatalogModelEntry[];
  totalVariants: number;
  hiddenSiblings: Array<{ id: string; name: string; href?: string }>;
}

function groupPrecomputedEntries(
  allEntries: readonly PrecomputedCatalogModelEntry[],
  filteredEntries: readonly PrecomputedCatalogModelEntry[],
): PrecomputedSeriesGroup[] {
  const groupKey = (entry: PrecomputedCatalogModelEntry) =>
    entry.series?.id ?? `family:${entry.model.modality}:${entry.model.familyId}`;

  const allByGroup = new Map<string, PrecomputedCatalogModelEntry[]>();
  for (const entry of allEntries) {
    const key = groupKey(entry);
    const bucket = allByGroup.get(key);
    if (bucket) bucket.push(entry);
    else allByGroup.set(key, [entry]);
  }

  const filteredByGroup = new Map<string, PrecomputedCatalogModelEntry[]>();
  for (const entry of filteredEntries) {
    const key = groupKey(entry);
    const bucket = filteredByGroup.get(key);
    if (bucket) bucket.push(entry);
    else filteredByGroup.set(key, [entry]);
  }

  const orderBySeries = (
    items: PrecomputedCatalogModelEntry[],
    series?: PrecomputedCatalogModelEntry['series'],
  ) => {
    if (!series) return items;
    const rank = new Map(series.modelIds.map((id, index) => [id, index]));
    return [...items].sort(
      (left, right) =>
        (rank.get(left.model.id) ?? Number.MAX_SAFE_INTEGER) -
        (rank.get(right.model.id) ?? Number.MAX_SAFE_INTEGER),
    );
  };

  const groups: PrecomputedSeriesGroup[] = [];
  for (const [key, matches] of filteredByGroup) {
    const series = matches[0]!.series;
    const orderedMatches = orderBySeries(matches, series);
    const orderedAll = orderBySeries(allByGroup.get(key) ?? matches, series);
    const matchedIds = new Set(orderedMatches.map((entry) => entry.model.id));
    const first = orderedAll[0] ?? orderedMatches[0]!;
    groups.push({
      id: series?.id ?? key,
      name: series?.name ?? first.model.name,
      description: series?.description ?? first.model.description,
      href: series ? `/${series.id}` : first.href,
      provider: first.provider,
      modality: first.model.modality,
      entries: orderedMatches,
      totalVariants: orderedAll.length,
      hiddenSiblings: orderedAll
        .filter((entry) => !matchedIds.has(entry.model.id))
        .map((entry) => ({ id: entry.model.id, name: entry.model.name, href: entry.href })),
    });
  }
  return groups;
}

const EMPTY_BUCKET: PrecomputedCatalogRegionBucket = {
  routeCount: 0,
  disclosedRegions: [],
  hasGlobal: false,
  regionText: 'No hosted routes listed',
  pricing: { lowest: null, savings: null },
};

export function ModelsCatalogView({
  entries,
  collections,
  regions,
  previewItems = [],
  previewMediaBaseUrl,
  initialQuery = '',
  initialModality = 'all',
  initialRegion = 'all',
  initialCollection = 'all',
  syncUrlParams = false,
}: {
  entries: readonly PrecomputedCatalogModelEntry[];
  collections: readonly CatalogCollectionSummary[];
  regions: readonly string[];
  previewItems?: readonly PreviewModelCardItem[];
  previewMediaBaseUrl?: string;
  initialQuery?: string;
  initialModality?: CatalogModalityFilter;
  initialRegion?: string;
  initialCollection?: string;
  syncUrlParams?: boolean;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [modality, setModality] = useState(initialModality);
  const [region, setRegion] = useState(initialRegion);
  const [collection, setCollection] = useState(initialCollection);

  useIsomorphicLayoutEffect(() => {
    if (!syncUrlParams || typeof window === 'undefined') return;
    const applyFromLocation = () => {
      const params = new URLSearchParams(window.location.search);
      const qParam = params.get('q');
      const modalityParam = params.get('modality');
      const regionParam = params.get('region');
      const collectionParam = params.get('collection');
      setQuery(qParam ?? '');
      setModality(parseCatalogModalityParam(modalityParam));
      setRegion(
        regionParam && isDisclosedRegion(regionParam) && regions.includes(regionParam)
          ? regionParam
          : 'all',
      );
      setCollection(
        collectionParam && collections.some((item) => item.slug === collectionParam)
          ? collectionParam
          : 'all',
      );
    };
    applyFromLocation();
    window.addEventListener('popstate', applyFromLocation);
    return () => window.removeEventListener('popstate', applyFromLocation);
  }, [syncUrlParams, regions, collections]);

  const selectedCollection = useMemo(
    () => (collection === 'all' ? undefined : collections.find((item) => item.slug === collection)),
    [collections, collection],
  );
  const collectionModelIds = useMemo(
    () => (selectedCollection ? new Set(selectedCollection.modelIds) : null),
    [selectedCollection],
  );
  const filtered = useMemo(
    () =>
      entries.filter(
        (entry) =>
          (modality === 'all' || entry.model.modality === modality) &&
          (!collectionModelIds || collectionModelIds.has(entry.model.id)) &&
          (region === 'all' || entry.regions.includes(region)) &&
          entry.search.includes(query.trim().toLowerCase()),
      ),
    [entries, modality, collectionModelIds, region, query],
  );
  const groups = useMemo(() => groupPrecomputedEntries(entries, filtered), [entries, filtered]);
  const matchingPreviews = useMemo(() => {
    if (region !== 'all' || collection !== 'all') return [];
    const term = query.trim().toLowerCase();
    return previewItems.filter((item) => {
      if (modality !== 'all' && item.modality !== modality) return false;
      if (!term) return true;
      const haystack =
        `${item.id} ${item.name} ${item.providerName} ${item.modality} ${item.badgeLabel} ${item.tagline} preview coming soon`.toLowerCase();
      return haystack.includes(term);
    });
  }, [previewItems, region, collection, modality, query]);

  return (
    <>
      <div className="catalog-toolbar">
        <label className="search-box">
          <Icon name="search" size={18} />
          <input
            aria-label="Search models, providers or regions"
            placeholder="Search models, providers or regions…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="segmented" aria-label="Model type" data-early-click>
          {(['all', 'video', 'image', 'audio', '3d', 'world'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={modality === value ? 'selected' : ''}
              aria-pressed={modality === value}
              aria-label={value === 'all' ? 'All models' : undefined}
              onClick={() => setModality(value)}
            >
              {value === 'all' ? 'All' : modalityLabel(value)}
            </button>
          ))}
        </div>
        <label className="region-filter">
          <Icon name="globe" size={16} />
          <select
            aria-label="Filter endpoint region"
            value={region}
            onChange={(event) => setRegion(event.target.value)}
          >
            <option value="all">All regions</option>
            {regions.map((value) => (
              <option key={value} value={value}>
                {formatDisclosedRegion(value) ?? value}
              </option>
            ))}
          </select>
        </label>
      </div>
      {collections.length > 0 && (
        <div
          className="collection-pills"
          role="group"
          aria-label="Curated collections"
          data-testid="collection-pills"
          data-early-click
        >
          <button
            type="button"
            className={`collection-pill${collection === 'all' ? ' selected' : ''}`}
            aria-pressed={collection === 'all'}
            data-collection-slug="all"
            onClick={() => setCollection('all')}
          >
            All collections
          </button>
          {collections.map((item) => (
            <button
              key={item.slug}
              type="button"
              className={`collection-pill${collection === item.slug ? ' selected' : ''}`}
              aria-pressed={collection === item.slug}
              data-collection-slug={item.slug}
              title={item.criteria}
              onClick={() => setCollection(collection === item.slug ? 'all' : item.slug)}
            >
              <span>{item.name}</span>
              <span className="collection-pill-count">{item.modelCount}</span>
            </button>
          ))}
        </div>
      )}
      {selectedCollection && (
        <div className="collection-criteria-bar" data-testid="collection-criteria">
          <p>
            <strong>{selectedCollection.name}:</strong> {selectedCollection.description}{' '}
            <span>Criteria: {selectedCollection.criteria}</span>
          </p>
          <button
            type="button"
            className="collection-criteria-clear"
            onClick={() => setCollection('all')}
          >
            Clear collection
          </button>
        </div>
      )}
      <div className="catalog-results-heading">
        <p aria-live="polite">
          {groups.length} model series · {filtered.length}{' '}
          {filtered.length === 1 ? 'exact variant' : 'exact variants'}
          {matchingPreviews.length > 0
            ? ` · ${matchingPreviews.length} ${matchingPreviews.length === 1 ? 'preview' : 'previews'}`
            : ''}
        </p>
        <span>Grouped by model series. Separate regional providers.</span>
      </div>
      {matchingPreviews.length > 0 && (
        <section
          className={previewStyles.previewShelf}
          style={{ marginTop: 0, marginBottom: '28px' }}
          aria-label="Preview and upcoming models"
        >
          <PreviewModelCards items={matchingPreviews} mediaBaseUrl={previewMediaBaseUrl} />
        </section>
      )}
      <div className="model-directory-list">
        {groups.map((group) => {
          const variantItems = group.entries.map((entry) => {
            const bucket = Object.hasOwn(entry.byRegion, region)
              ? entry.byRegion[region]!
              : EMPTY_BUCKET;
            return {
              ...entry,
              bucket,
            };
          });

          if (group.totalVariants <= 1) {
            const { model, provider, href, bucket } = variantItems[0]!;
            return (
              <section
                className="model-series-group single-variant"
                key={group.id}
                data-series-id={group.id}
                data-testid="model-series-group"
                data-media={group.modality}
                aria-label={`${group.name} model series`}
              >
                <article
                  className="model-directory-card"
                  data-model-id={model.id}
                  data-media={model.modality}
                >
                  <div className="model-directory-main">
                    <div className="model-directory-provider">
                      <span className="provider-icon-tile" aria-hidden="true">
                        <ProviderIcon
                          providerId={modelProviderIconId(model.id, provider?.id)}
                          fallback={(provider?.name ?? model.creator).slice(0, 1)}
                          size={17}
                        />
                      </span>
                      {provider ? (
                        <a href={`/${provider.id}`}>{provider.name}</a>
                      ) : (
                        <span>{model.creator}</span>
                      )}
                      {provider && provider.name !== model.creator && (
                        <span className="variant-creator">by {model.creator}</span>
                      )}
                      <span className="modality-tag">{modalityLabel(model.modality)}</span>
                      {model.openness === 'open-weights' && (
                        <span className="weight-tag">Open weights</span>
                      )}
                      {model.lifecycleLabel && <span>{model.lifecycleLabel}</span>}
                    </div>
                    <h2>
                      <a className="model-card-primary-link" href={href}>
                        {model.name}
                        <Icon name="arrow" size={20} />
                      </a>
                    </h2>
                    <p>{model.description}</p>
                    <div className="model-directory-source">
                      <code>{model.id}</code>
                      <a href={model.sourceUrl} target="_blank" rel="noreferrer">
                        Original model ↗
                      </a>
                    </div>
                  </div>
                  <div className="model-directory-offerings">
                    <CardPricing summary={bucket.pricing} variant="directory" />
                    <div className="model-directory-route-stat">
                      <strong>
                        {bucket.routeCount}{' '}
                        <span>{routeCountLabel(bucket.routeCount, region)}</span>
                      </strong>
                      {bucket.regionText && <p>{bucket.regionText}</p>}
                    </div>
                    <a href={href}>
                      Compare providers <Icon name="arrow" size={15} />
                    </a>
                  </div>
                </article>
              </section>
            );
          }

          const groupRoutesCount = variantItems.reduce(
            (sum, item) => sum + item.bucket.routeCount,
            0,
          );
          const groupRegionText = combineRegionText(
            groupRoutesCount,
            variantItems.map((item) => item.bucket),
          );
          const groupPricing = aggregateCardPricingSummaries(
            variantItems.map((item) => item.bucket.pricing),
          );
          const columns = variantGridColumns(variantItems.length);

          return (
            <section
              className="model-series-group has-variants"
              key={group.id}
              data-series-id={group.id}
              data-testid="model-series-group"
              data-media={group.modality}
              aria-label={`${group.name} model series`}
            >
              <div className="model-series-header">
                <div className="model-series-intro">
                  <div className="model-series-kicker">
                    <span className="provider-icon-tile" aria-hidden="true">
                      <ProviderIcon
                        providerId={modelProviderIconId(
                          variantItems[0]!.model.id,
                          group.provider?.id,
                        )}
                        fallback={(group.provider?.name ?? variantItems[0]!.model.creator).slice(
                          0,
                          1,
                        )}
                        size={17}
                      />
                    </span>
                    {group.provider ? (
                      <a href={`/${group.provider.id}`}>{group.provider.name}</a>
                    ) : (
                      <span>{variantItems[0]!.model.creator}</span>
                    )}
                    <span className="modality-tag">{modalityLabel(group.modality)}</span>
                    <span className="variant-count-tag">
                      {variantItems.length === group.totalVariants
                        ? `${group.totalVariants} variants`
                        : `${variantItems.length} of ${group.totalVariants} variants`}
                    </span>
                  </div>
                  <h2 className="model-series-title">
                    {group.href ? (
                      <a className="model-series-primary-link" href={group.href}>
                        {group.name}
                        <Icon name="arrow" size={20} />
                      </a>
                    ) : (
                      group.name
                    )}
                  </h2>
                  <p className="model-series-description">{group.description}</p>
                </div>
                <div className="model-series-summary">
                  <CardPricing
                    summary={groupPricing}
                    variant="directory"
                    multiVariant={variantItems.length > 1}
                  />
                  <div className="model-directory-route-stat">
                    <strong>
                      {groupRoutesCount} <span>{routeCountLabel(groupRoutesCount, region)}</span>
                    </strong>
                    {groupRegionText && <p>{groupRegionText}</p>}
                  </div>
                  {group.href && (
                    <a href={group.href}>
                      Explore series <Icon name="arrow" size={15} />
                    </a>
                  )}
                </div>
              </div>
              <div className="model-series-variants" data-columns={columns}>
                {variantItems.map(({ model, href, bucket }) => (
                  <article
                    className="model-directory-card variant-card"
                    key={model.id}
                    data-model-id={model.id}
                    data-media={model.modality}
                  >
                    <div className="model-directory-main">
                      <div className="model-directory-provider">
                        <span className="variant-creator">
                          <ProviderIcon
                            providerId={modelProviderIconId(model.id)}
                            fallback={model.creator.slice(0, 1)}
                            size={14}
                          />
                          <span>by {model.creator}</span>
                        </span>
                        {model.openness === 'open-weights' && (
                          <span className="weight-tag">Open weights</span>
                        )}
                        {model.lifecycleLabel && <span>{model.lifecycleLabel}</span>}
                      </div>
                      <h3>
                        <a className="model-card-primary-link" href={href}>
                          {model.name}
                          <Icon name="arrow" size={17} />
                        </a>
                      </h3>
                      <p>{model.description}</p>
                      <div className="model-directory-source">
                        <code>{model.id}</code>
                        <a href={model.sourceUrl} target="_blank" rel="noreferrer">
                          Original model ↗
                        </a>
                      </div>
                    </div>
                    <div className="model-directory-offerings">
                      <CardPricing
                        summary={bucket.pricing}
                        variant={columns === 1 ? 'directory' : 'compact'}
                      />
                      <div className="model-directory-route-stat">
                        <strong>
                          {bucket.routeCount}{' '}
                          <span>{routeCountLabel(bucket.routeCount, region)}</span>
                        </strong>
                        {bucket.regionText && <p>{bucket.regionText}</p>}
                      </div>
                      <a href={href}>
                        Compare providers <Icon name="arrow" size={14} />
                      </a>
                    </div>
                  </article>
                ))}
              </div>
              {group.hiddenSiblings.length > 0 && (
                <div className="model-series-siblings">
                  <span>Also in {group.name}:</span>
                  {group.hiddenSiblings.map((sibling) => (
                    <a key={sibling.id} href={sibling.href}>
                      {sibling.name}
                      <Icon name="chevron" size={11} />
                    </a>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
      {!filtered.length && !matchingPreviews.length && (
        <div className="empty-state">
          <Icon name="search" size={30} />
          <h2>No matching models.</h2>
          <p>Try a different name, provider or region.</p>
          <button
            type="button"
            className="button button-outline"
            onClick={() => {
              setQuery('');
              setModality('all');
              setRegion('all');
              setCollection('all');
            }}
          >
            Clear filters
          </button>
        </div>
      )}
    </>
  );
}
