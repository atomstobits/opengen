import {
  canonicalModelId,
  sortOperations,
  type Model,
  type Operation,
} from '@media-router/contracts';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import {
  buildModelConnectGuide,
  buildOperationGuideLinks,
  type ModelConnectGuide,
} from '@media-router/docs';
import type { Metadata } from 'next';
import { notFound, redirect, permanentRedirect } from 'next/navigation';
import {
  catalog,
  generationProfiles,
  getModel,
  getModelProvider,
  getModelRoutes,
  getPreviewModelSeries,
  getSeries,
  modelSeries,
  previewModelSeries,
  seriesHref,
} from '@media-router/catalog';
import { ProviderIcon } from '../../brand-icons';
import { sliceCatalogForModels } from '../../catalog-slice';
import { PreviewModelPage } from '../../preview-model-page';
import { Footer, Icon, SiteHeader, CopyButton } from '../../ui';
import { SeriesConnectSection, type SeriesConnectVariantOption } from '../../series-connect';
import { SeriesProviders, type VariantCapabilitySummary } from '../../series-content';
import { SeriesHeroActions, SeriesWalkthroughCallout } from '../../series-query-sync';
import { buildSeriesPricingSummary } from '../../series-pricing-summary';
import { SeriesSidebar } from '../../series-sidebar';
import {
  JsonLd,
  previewSeriesMetadata,
  seriesMetadata,
  seriesStructuredData,
  seriesReviewDate,
} from '../../seo';

export const revalidate = 3600;

function summarizeVariantCapabilities(
  modelId: string,
  modality: Model['modality'],
): VariantCapabilitySummary | undefined {
  const profiles = generationProfiles(modelId);
  if (!profiles.length) return undefined;
  const operations = profiles.map((profile) => profile.operation);
  const resolutions = [...new Set(profiles.flatMap((profile) => profile.capabilities.resolutions))];
  const aspectRatios = [
    ...new Set(profiles.flatMap((profile) => profile.capabilities.aspectRatios)),
  ];
  const qualities = [...new Set(profiles.flatMap((profile) => profile.capabilities.quality ?? []))];
  const durations = profiles.flatMap((profile) =>
    profile.capabilities.duration ? [profile.capabilities.duration] : [],
  );
  let duration: string | undefined;
  if (durations.length) {
    const min = Math.min(...durations.map((item) => item.minimum));
    const max = Math.max(...durations.map((item) => item.maximum));
    const hasAuto = durations.some((item) => item.auto);
    duration = `${min === max ? `${min}s` : `${min}–${max}s`}${hasAuto ? ' (auto supported)' : ''}`;
  }
  const audioValues = [...new Set(profiles.map((profile) => profile.capabilities.audio))];
  let audio: string | undefined;
  if (modality === 'video') {
    const labels = audioValues.flatMap((value) =>
      value === 'switchable'
        ? ['Optional (toggleable)']
        : value === 'always-on'
          ? ['Always on']
          : value === 'unsupported'
            ? ['No audio']
            : [],
    );
    if (labels.length) audio = labels.join(', ');
  }
  const countMaximum = Math.max(1, ...profiles.map((profile) => profile.capabilities.countMaximum));
  const promptMaximums = profiles.flatMap((profile) =>
    typeof profile.promptMaximum === 'number' && profile.promptMaximum > 0
      ? [profile.promptMaximum]
      : [],
  );
  const promptMaximum = promptMaximums.length ? Math.max(...promptMaximums) : undefined;
  const args = [
    ...new Set(
      profiles.flatMap((profile) => [
        ...profile.commonArguments,
        ...profile.modelSpecificArguments,
      ]),
    ),
  ];
  const primaryOperation = operations[0]!;
  return {
    operations,
    resolutions,
    aspectRatios,
    qualities,
    ...(duration ? { duration } : {}),
    ...(audio ? { audio } : {}),
    countMaximum,
    ...(promptMaximum ? { promptMaximum } : {}),
    arguments: args,
    schemaHref: `/v1/models/schema?modelId=${encodeURIComponent(modelId)}&operation=${encodeURIComponent(primaryOperation)}`,
  };
}

type Props = {
  params: Promise<{ provider: string; series: string }>;
};

export function generateStaticParams() {
  return [...modelSeries, ...previewModelSeries].map((series) => {
    const [provider, slug] = series.id.split('/');
    return { provider, series: slug };
  });
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { provider, series: slug } = await params;
  const id = `${provider}/${slug}`;
  const series = getSeries(id);
  if (series) return seriesMetadata(series);
  const preview = getPreviewModelSeries(id);
  if (preview) {
    const previewProvider = getModelProvider(preview.providerId);
    if (previewProvider) return previewSeriesMetadata(preview, previewProvider);
  }
  return { title: 'Page Not Found | OpenGen', robots: { index: false, follow: false } };
}

export default async function ModelSeriesPage({ params }: Props) {
  const { provider: providerSlug, series: slug } = await params;
  const id = `${providerSlug}/${slug}`;
  const series = getSeries(id);
  if (!series) {
    const preview = getPreviewModelSeries(id);
    if (preview) {
      const previewProvider = getModelProvider(preview.providerId);
      if (previewProvider) {
        return <PreviewModelPage preview={preview} modelProvider={previewProvider} />;
      }
    }
    const exact = getModel(id);
    const canonical = exact ? seriesHref(exact.id) : undefined;
    if (canonical) {
      if (canonicalModelId(id) !== id) permanentRedirect(canonical);
      redirect(canonical);
    }
    notFound();
  }
  const modelProvider = getModelProvider(series.providerId);
  if (!modelProvider) notFound();
  const models = series.modelIds.flatMap((modelId) => {
    const model = getModel(modelId);
    return model ? [model] : [];
  });
  const routesByModel = new Map(
    models.map((model) => [model.id, getModelRoutes(model.id, catalog)]),
  );
  const routes = models.flatMap((model) => routesByModel.get(model.id) ?? []);
  const seriesCatalog = sliceCatalogForModels(catalog, models, routes);
  const pricingSummary = buildSeriesPricingSummary(series, seriesCatalog);
  const servingProviderIds = [
    ...new Set(
      routes.flatMap((route) => {
        const deployment = seriesCatalog.deployments.find((item) => item.id === route.deploymentId);
        return deployment ? [deployment.providerId] : [];
      }),
    ),
  ];
  const capabilitiesByModel = Object.fromEntries(
    models.flatMap((model) => {
      const summary = summarizeVariantCapabilities(model.id, model.modality);
      return summary ? [[model.id, summary]] : [];
    }),
  );
  const first = models[0]!;
  const connectGuidesByKey: Record<string, ModelConnectGuide> = {};
  const agentPromptByModel: Record<string, string> = {};
  const defaultOperationByModel: Record<string, Operation> = {};
  const modelNamesById: Record<string, string> = {};
  const connectVariants: SeriesConnectVariantOption[] = [];

  for (const model of models) {
    modelNamesById[model.id] = model.name;
    const defaultGuide = buildModelConnectGuide({
      modelId: model.id,
      origin: '{{ORIGIN}}',
      catalog: seriesCatalog,
    });
    agentPromptByModel[model.id] = defaultGuide.agentPrompt;
    defaultOperationByModel[model.id] = defaultGuide.operation;
    connectVariants.push({
      modelId: model.id,
      modelName: model.name,
      operations: defaultGuide.operations,
    });
    for (const operation of defaultGuide.operations) {
      const guide =
        operation === defaultGuide.operation
          ? defaultGuide
          : buildModelConnectGuide({
              modelId: model.id,
              operation,
              origin: '{{ORIGIN}}',
              catalog: seriesCatalog,
            });
      const key = `${model.id}::${operation}`;
      connectGuidesByKey[key] = guide;
    }
  }

  const seriesDocOperations = sortOperations(routes.flatMap((route) => route.operations));
  const seriesGuideLinks = buildOperationGuideLinks(seriesDocOperations);
  const firstFrameModelIds = [
    ...new Set(
      routes
        .filter(
          (route) =>
            route.operations.includes('image-to-video') &&
            getGenerationDefinition(route.modelId, 'image-to-video')?.capabilities.frames.first,
        )
        .map((route) => route.modelId),
    ),
  ];

  return (
    <>
      <JsonLd data={seriesStructuredData(series)} />
      <SiteHeader active="catalog" />
      <main className="series-page page-width" data-media={first.modality}>
        <div className="page-breadcrumb">
          <a href="/models">Models</a>
          <span>/</span>
          <a href={`/${modelProvider.id}`}>{modelProvider.name}</a>
          <span>/</span>
          <span>{series.name}</span>
        </div>
        <header className="series-hero">
          <div className="series-hero-copy">
            <div className="hero-kicker">
              <span className="status-dot" />
              <a className="hero-kicker-provider" href={`/${modelProvider.id}`}>
                <ProviderIcon
                  providerId={modelProvider.id}
                  fallback={modelProvider.name.slice(0, 1)}
                  size={14}
                />
                <span>{modelProvider.name}</span>
              </a>
              <span>/</span> MODEL SERIES
            </div>
            <div className="provider-hero-heading">
              <span className="provider-hero-mark series-hero-mark" aria-hidden="true">
                <ProviderIcon
                  providerId={modelProvider.id}
                  fallback={modelProvider.name.slice(0, 1)}
                  size={28}
                />
              </span>
              <h1>
                {series.name}{' '}
                <span className="series-hero-title-suffix">API &amp; MCP Pricing</span>
              </h1>
            </div>
            <div className="series-canonical-id">
              <code>{series.id}</code>
              <CopyButton text={series.id} label="Copy series ID" />
              <span className="series-meta-sep" aria-hidden="true">
                ·
              </span>
              <a
                className="series-source-link"
                href={first.source.url}
                target="_blank"
                rel="noreferrer"
              >
                Original model <Icon name="external" size={13} />
              </a>
            </div>
            <p>{series.description}</p>
            <SeriesHeroActions
              defaultModelId={first.id}
              validModelIds={series.modelIds}
              defaultOperationByModel={defaultOperationByModel}
              agentPromptByModel={agentPromptByModel}
              modelNamesById={modelNamesById}
            />
          </div>
          <div className="provider-stats series-hero-stats">
            <div className="series-hero-stats-grid">
              <div>
                <strong>{models.length}</strong>
                <span>{models.length === 1 ? 'exact variant' : 'exact variants'}</span>
              </div>
              <div>
                <strong>{servingProviderIds.length}</strong>
                <span>serving providers</span>
              </div>
              <div>
                <strong>{routes.length}</strong>
                <span>regional routes</span>
              </div>
            </div>
            {pricingSummary.lowest && (
              <div className="series-hero-price-foot" data-testid="series-hero-price">
                <span
                  title={
                    pricingSummary.lowest.unit === 'megapixel'
                      ? `1 MP standard image equivalent (${pricingSummary.lowest.unitPriceLabel})`
                      : undefined
                  }
                >
                  From <strong>{pricingSummary.lowest.compactUnitPrice}</strong>
                </span>
                {pricingSummary.savings && pricingSummary.savings.maxPercentOff > 0 && (
                  <span className="series-hero-spread">
                    Up to {pricingSummary.savings.maxPercentOff}% spread
                  </span>
                )}
              </div>
            )}
          </div>
        </header>
        <div className="series-layout">
          <SeriesSidebar
            routeCount={routes.length}
            variants={models.map((model) => ({
              id: model.id,
              name: model.name,
              creator: model.creator,
              routeCount: routesByModel.get(model.id)?.length ?? 0,
            }))}
          />
          <div className="series-main">
            <SeriesProviders
              catalog={seriesCatalog}
              models={models}
              capabilitiesByModel={capabilitiesByModel}
              agentPromptByModel={agentPromptByModel}
            />
            <SeriesConnectSection
              key={series.id}
              seriesId={series.id}
              initialModelId={first.id}
              variants={connectVariants}
              guidesByKey={connectGuidesByKey}
              seriesGuideLinks={seriesGuideLinks}
            />
            <section className="series-about" id="about">
              <span className="eyebrow">MODEL IDENTITY & EVIDENCE</span>
              <h2>About {series.name} API access</h2>
              <p>
                This series belongs to <a href={`/${modelProvider.id}`}>{modelProvider.name}</a>.
                Each variant keeps its own API model ID, author, license and provider routes. A
                provider switch preserves the selected variant.
              </p>
              <h3>Which variants are included?</h3>
              <p>
                {models.map((model) => model.name).join(', ')}. Their exact model IDs, authors and
                licenses are listed separately above.
              </p>
              <h3>Which providers are listed?</h3>
              <p>
                {servingProviderIds
                  .flatMap((providerId) => {
                    const provider = seriesCatalog.providers.find((item) => item.id === providerId);
                    return provider ? [provider.name] : [];
                  })
                  .join(', ')}
                . Every documented regional deployment has its own provider row; a listed offering
                is not a claim that credentials are configured or that a live generation was tested.
              </p>
              <h3>How are prices and performance compared?</h3>
              <p data-testid="series-about-pricing-summary">
                {pricingSummary.proseSentences.join(' ')}
              </p>
              <p>
                The table lists supported resolutions and shows available prices per video second or
                image. The price details include the provider&apos;s billing terms and source.
                Latency percentiles and technical success rates use this installation&apos;s
                observations. Missing measurements remain unknown, and generation success is not
                provider uptime.
              </p>
              <SeriesWalkthroughCallout
                validModelIds={series.modelIds}
                firstFrameModelIds={firstFrameModelIds}
              />
              <div className="series-license-list">
                {models.map((model) => (
                  <div key={model.id}>
                    <strong>{model.name}</strong>
                    <span>{model.license}</span>
                    <a href={model.source.url} target="_blank" rel="noreferrer">
                      Source ↗
                    </a>
                  </div>
                ))}
              </div>
              <p className="detail-note">
                Latest catalog source check: {seriesReviewDate(series)}. Documented offerings are
                not live-verification claims. Published prices retain their own units; missing
                prices and measurements remain unknown.
              </p>
            </section>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
