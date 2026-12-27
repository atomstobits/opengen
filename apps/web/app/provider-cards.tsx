import { catalog, getModel, getModelProvider, seriesHref } from '@media-router/catalog';
import { isRetired } from '@media-router/contracts/route-helpers';
import type { ModelSeries } from '@media-router/contracts';
import { ProviderIcon } from './brand-icons';
import { CardPricing } from './card-pricing';
import { withExpectedCosts } from '@media-router/catalog/expected-costs';
import { seriesLifecycleLabel } from './model-groups';
import { summarizeSeriesCardPricing } from './route-pricing-comparison';
import { Icon } from './ui';

export function SeriesCards({
  series,
  compact = false,
}: {
  series: ModelSeries[];
  compact?: boolean;
}) {
  return (
    <div className="series-card-list">
      {series.map((item) => {
        const models = item.modelIds.flatMap((id) => {
          const model = getModel(id);
          return model && !isRetired(model) ? [model] : [];
        });
        const routes = catalog.routes.filter(
          (route) => route.status !== 'retired' && item.modelIds.includes(route.modelId),
        );
        const routeCount = routes.length;
        const owner = getModelProvider(item.providerId);
        const ending = seriesLifecycleLabel(item);
        const pricing = summarizeSeriesCardPricing(models, {
          ...catalog,
          routes: withExpectedCosts(routes),
        });
        return (
          <article
            className="series-card"
            key={item.id}
            data-testid="series-card"
            data-series-id={item.id}
            data-media={models[0]?.modality}
          >
            <div className="series-card-top">
              <span className="provider-icon-tile large" aria-hidden="true">
                <ProviderIcon
                  providerId={item.providerId}
                  fallback={(owner?.name ?? item.providerId).slice(0, 1)}
                  size={24}
                />
              </span>
              <div>
                <a className="series-card-owner" href={`/${item.providerId}`}>
                  {owner?.name}
                </a>
                <h2>
                  <a href={`/${item.id}`}>{item.name}</a>
                </h2>
              </div>
              <a
                className="series-card-arrow"
                aria-label={`Explore ${item.name} series`}
                href={`/${item.id}`}
              >
                <Icon name="arrow" size={19} />
              </a>
            </div>
            <p>{item.description}</p>
            <div className="series-card-footer">
              <CardPricing summary={pricing} variant="series" multiVariant={models.length > 1} />
              <div className="series-card-meta">
                <span>
                  {models[0]?.modality === 'video'
                    ? 'Video'
                    : models[0]?.modality === 'audio'
                      ? 'Audio'
                      : models[0]?.modality === '3d'
                        ? '3D'
                        : models[0]?.modality === 'world'
                          ? 'World'
                          : 'Image'}
                </span>
                <span>
                  {models.length} {models.length === 1 ? 'variant' : 'variants'}
                </span>
                <span>
                  {routeCount} {routeCount === 1 ? 'provider route' : 'provider routes'}
                </span>
                {ending && <span>{ending}</span>}
              </div>
              {!compact && (
                <div className="provider-model-links">
                  {models.map((model) => (
                    <a key={model.id} href={seriesHref(model.id)}>
                      {model.name}
                      <Icon name="chevron" size={11} />
                    </a>
                  ))}
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
