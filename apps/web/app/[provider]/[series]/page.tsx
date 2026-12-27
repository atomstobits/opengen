import { canonicalModelId, isRetired, sortOperations, type Model } from '@media-router/contracts';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import {
  buildModelConnectGuide,
  buildOperationGuideLinks,
  type ModelConnectGuide,
} from '@media-router/docs';
import { Fragment } from 'react';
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
  isListedSeries,
  listedSeries,
  modelSeries,
  previewModelSeries,
  seriesHref,
} from '@media-router/catalog';
import { LifecycleNotice, LifecycleSummary } from '../../audio-capabilities';
import styles from '../../audio-capabilities.module.css';
import { ModelIcon, ProviderIcon } from '../../brand-icons';
import { sliceCatalogForModels } from '../../catalog-slice';
import { Footer, Icon, SiteHeader, CopyButton } from '../../ui';
import { replacementLinks } from '../../model-replacements';
import { SeriesConnectSection, type SeriesConnectVariantOption } from '../../series-connect';
import { SeriesProviders, type VariantCapabilitySummary } from '../../series-content';
import { SeriesSignup, SeriesWalkthroughCallout } from '../../series-query-sync';
import { buildSeriesPricingSummary } from '../../series-pricing-summary';
import { cheapest, quoteLabel, seriesEstimates } from '../../series-estimates';
import { seriesPriceModels } from '../../home-price-data';
import {
  SeriesPricing,
  SeriesHighlights,
  QuickEstimate,
  SeriesMobileStickyBar,
} from '../../series-quote';
import { webEdition } from '@opengen/web-edition';
import { collectExamples, getEditionGalleryExamples } from '../../example-library';
import { SeriesExamples } from '../../series-examples';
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
  if (modality === 'video' || modality === 'world') {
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
  const meshFormat =
    modality === '3d' &&
    profiles.some(
      (profile) =>
        profile.defaults.outputFormat === 'glb' || profile.commonArguments.includes('outputFormat'),
    )
      ? '.glb (glTF Binary)'
      : undefined;
  const maxImageRefCount =
    modality === '3d'
      ? Math.max(
          0,
          ...profiles.map((profile) => profile.capabilities.references.maximum.image ?? 0),
        )
      : 0;
  const maxImageReferences = maxImageRefCount > 0 ? maxImageRefCount : undefined;
  const sessionCap =
    modality === 'world'
      ? profiles.find((profile) => profile.capabilities.session)?.capabilities.session
      : undefined;
  const session = sessionCap
    ? {
        minBillableSeconds: sessionCap.minBillableSeconds,
        defaultMaxDurationSeconds: sessionCap.defaultMaxDurationSeconds,
        maxDurationSeconds: sessionCap.maxDurationSeconds,
        ...(sessionCap.fps ? { fps: sessionCap.fps } : {}),
        controls: [...sessionCap.controls],
      }
    : undefined;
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
    ...(meshFormat ? { meshFormat } : {}),
    ...(maxImageReferences ? { maxImageReferences } : {}),
    ...(session ? { session } : {}),
    countMaximum,
    ...(promptMaximum ? { promptMaximum } : {}),
    arguments: args,
    schemaHref: `/v1/models/schema?modelId=${encodeURIComponent(modelId)}&operation=${encodeURIComponent(primaryOperation)}`,
  };
}

function modalityHeadingLabel(modality: Model['modality']): string {
  return modality === '3d' ? '3D' : modality;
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
        const { PreviewModelPage } = await import('../../preview-model-page');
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
  const allModels = series.modelIds.flatMap((modelId) => {
    const model = getModel(modelId);
    return model ? [model] : [];
  });
  const liveModels = allModels.filter((model) => !isRetired(model));
  const models = [...liveModels, ...allModels.filter(isRetired)];
  const retired = liveModels.length === 0;
  const routesByModel = new Map(
    models.map((model) => [
      model.id,
      getModelRoutes(model.id, catalog).filter((route) => route.status !== 'retired'),
    ]),
  );
  const routes = models.flatMap((model) => routesByModel.get(model.id) ?? []);
  const seriesCatalog = sliceCatalogForModels(catalog, models, routes);
  const examples = collectExamples(seriesCatalog, await getEditionGalleryExamples());
  const pricingSummary = buildSeriesPricingSummary(series, seriesCatalog);
  // The first sentence is the starting price; the rest compares providers and regions.
  const [priceAnswer, ...priceComparison] = pricingSummary.proseSentences;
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
  const priceModels = seriesPriceModels(series.modelIds);
  const initialEstimate = seriesEstimates(priceModels).lowest;
  const defaultConnectModelId = initialEstimate?.model.id ?? first.id;
  const defaultConnectOperation = initialEstimate?.model.operation;
  const replacementsByModel = Object.fromEntries(
    models.map((model) => [model.id, replacementLinks(model, 'page')]),
  );
  const compareResolution = priceModels[0]?.sample.resolution;
  const fiveSecondQuotes = priceModels.flatMap((model) => {
    const estimate = cheapest(
      model,
      model.presets.filter((p) => p.duration === 5 && p.resolution === compareResolution),
    );
    return estimate ? [estimate] : [];
  });
  const connectVariants: SeriesConnectVariantOption[] = [];

  for (const model of liveModels) {
    const defaultGuide = buildModelConnectGuide({
      modelId: model.id,
      origin: '{{ORIGIN}}',
      catalog: seriesCatalog,
    });
    agentPromptByModel[model.id] = defaultGuide.agentPrompt;
    connectVariants.push({
      id: model.id,
      name: model.name,
      operations: defaultGuide.operations,
    });
    // Serialize only the initial active variant/operation guide into SSR HTML; alternate
    // variants/operations are fetched on demand from /api/model-connect to keep RSC payload lean.
    if (model.id === defaultConnectModelId) {
      const targetOperation =
        defaultConnectOperation && defaultGuide.operations.includes(defaultConnectOperation)
          ? defaultConnectOperation
          : defaultGuide.operation;
      const initialGuide =
        targetOperation === defaultGuide.operation
          ? defaultGuide
          : buildModelConnectGuide({
              modelId: model.id,
              operation: targetOperation,
              origin: '{{ORIGIN}}',
              catalog: seriesCatalog,
            });
      connectGuidesByKey[`${model.id}::${targetOperation}`] = initialGuide;
    }
  }

  const seriesDocOperations = sortOperations(routes.flatMap((route) => route.operations));
  const seriesGuideLinks = buildOperationGuideLinks(seriesDocOperations);
  const editorialGuides = webEdition.getSeriesEditorialGuides?.(series.id) ?? [];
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
  const providerSiblings = [...listedSeries(), ...previewModelSeries].filter(
    (item) => item.providerId === series.providerId && item.id !== series.id,
  );
  const providerSiblingIds = new Set(providerSiblings.map((item) => item.id));
  const modalitySeries = modelSeries.filter(
    (item) => getModel(item.modelIds[0] ?? '')?.modality === first.modality,
  );
  const currentModalityIdx = modalitySeries.findIndex((item) => item.id === series.id);
  const rotatedModalitySeries =
    currentModalityIdx >= 0
      ? [
          ...modalitySeries.slice(currentModalityIdx + 1),
          ...modalitySeries.slice(0, currentModalityIdx),
        ]
      : modalitySeries;
  const sameModalityPeers = rotatedModalitySeries
    .filter(
      (item) => item.id !== series.id && !providerSiblingIds.has(item.id) && isListedSeries(item),
    )
    .slice(0, 8);

  return (
    <>
      <JsonLd data={seriesStructuredData(series, examples)} />
      <SiteHeader active="catalog" />
      <main className="series-page series-pricing page-width" data-media={first.modality}>
        <div className="page-breadcrumb">
          <a href="/models">Models</a>
          <span>/</span>
          <a href={`/${modelProvider.id}`}>{modelProvider.name}</a>
          <span>/</span>
          <span>
            <ModelIcon modelId={series.id} size={14} inline />
            {series.name}
          </span>
        </div>
        <SeriesPricing
          key={series.id}
          ids={(retired ? models : liveModels).map((model) => model.id)}
          models={priceModels}
        >
          <header className="series-hero">
            <div className="series-hero-copy">
              <div className="provider-hero-heading">
                <span className="provider-hero-mark series-hero-mark" aria-hidden="true">
                  <ProviderIcon
                    providerId={modelProvider.id}
                    fallback={modelProvider.name.slice(0, 1)}
                    size={30}
                    loading="eager"
                  />
                </span>
                <h1>
                  {series.name} <span className="sr-only">API &amp; MCP </span>
                  {!retired && 'Pricing'}
                </h1>
              </div>
              {!retired && (
                <>
                  <LifecycleSummary models={models} />
                  <SeriesHighlights
                    fallback={pricingSummary.lowest?.compactUnitPrice}
                    usualVideoPrice={pricingSummary.usualVideoPrice}
                  />
                  <SeriesSignup />
                </>
              )}
              <div className={retired ? 'series-meta ' + styles.retiredMeta : 'series-meta'}>
                {!retired && (
                  <>
                    <span>
                      {liveModels.length} {liveModels.length === 1 ? 'variant' : 'variants'}
                    </span>
                    <span>
                      {servingProviderIds.length}{' '}
                      {servingProviderIds.length === 1 ? 'provider' : 'providers'}
                    </span>
                    <span>No subscription</span>
                  </>
                )}
                {examples.length > 0 && (
                  <a href="#examples">
                    {examples.length} {examples.length === 1 ? 'example' : 'examples'}
                  </a>
                )}
                <a href={first.source.url} target="_blank" rel="noreferrer">
                  Model source <Icon name="external" size={12} />
                </a>
              </div>
            </div>
            {retired ? (
              <div>
                {models.map((model) => (
                  <LifecycleNotice
                    key={model.id}
                    model={model}
                    replacements={replacementsByModel[model.id]!}
                    named={models.length > 1}
                  />
                ))}
              </div>
            ) : (
              <QuickEstimate usualVideoPrice={pricingSummary.usualVideoPrice} />
            )}
          </header>
          <div className={retired ? styles.retired : 'series-layout'}>
            {!retired && (
              <SeriesSidebar
                exampleCount={examples.length}
                variants={models.map((model) => ({
                  id: model.id,
                  name: isRetired(model) ? `${model.name} (retired)` : model.name,
                }))}
              />
            )}
            <div className="series-main">
              <SeriesProviders
                catalog={seriesCatalog}
                models={models}
                capabilitiesByModel={capabilitiesByModel}
                agentPromptByModel={agentPromptByModel}
                replacementsByModel={replacementsByModel}
              />
              {examples.length > 0 && (
                <SeriesExamples
                  examples={examples}
                  models={models.map(({ id, name }) => ({ id, name }))}
                />
              )}
              {!retired && (
                <SeriesConnectSection
                  key={series.id}
                  variants={connectVariants}
                  guidesByKey={connectGuidesByKey}
                  seriesGuideLinks={seriesGuideLinks}
                />
              )}
              <section className="series-about" id="about">
                <span className="eyebrow">MODEL IDENTITY & EVIDENCE</span>
                <h2>About {series.name} MCP &amp; API access</h2>
                <p>
                  This series belongs to <a href={`/${modelProvider.id}`}>{modelProvider.name}</a>.
                  Each variant keeps its own API model ID, author, license and provider routes. A
                  provider switch preserves the selected variant.
                </p>
                <p>{series.description}</p>
                <div className="series-canonical-id">
                  <code>{series.id}</code>
                  <CopyButton text={series.id} label="Copy series ID" />
                </div>
                <h3>Which variants are included?</h3>
                <p>
                  {models.map((model, i) => (
                    <span key={model.id}>
                      {i > 0 ? ', ' : ''}
                      <a href={'#variant-' + model.id.replaceAll('/', '-')}>
                        <ModelIcon modelId={model.id} inline size={16} />
                        {model.name}
                      </a>
                    </span>
                  ))}
                  . Their exact model IDs, authors and licenses are listed separately above.
                </p>
                {servingProviderIds.length > 0 && (
                  <>
                    <h3>Which providers are listed?</h3>
                    <p>
                      {servingProviderIds
                        .flatMap((providerId) => {
                          const provider = seriesCatalog.providers.find(
                            (item) => item.id === providerId,
                          );
                          return provider ? [provider.name] : [];
                        })
                        .join(', ')}
                      . Each regional deployment has its own provider row. Check the verification
                      status and configured credentials before generating.
                    </p>
                  </>
                )}
                <h3>How much does {series.name} cost?</h3>
                <p data-testid="series-about-price">{priceAnswer}</p>
                {priceModels.length > 0 && (
                  <p>
                    Quick estimates use the lowest supported text-only sample for each variant at
                    the displayed settings.{' '}
                    {first.modality === 'audio' &&
                      'Audio billed by time shows a rate per output second.'}
                    Savings compare published unit prices across providers for matching inputs.
                    Final charges depend on usage.
                  </p>
                )}
                {fiveSecondQuotes.length > 1 && (
                  <>
                    <h3>How much is a 5-second {compareResolution} clip?</h3>
                    <p>
                      For text to video at these settings, the lowest estimated prices are{' '}
                      {fiveSecondQuotes
                        .map((q) => q.model.name + ' at ' + quoteLabel(q) + ' via ' + q.rate.label)
                        .join(', ')}
                      .
                    </p>
                  </>
                )}
                {priceComparison.length > 0 && (
                  <>
                    <h3>How do published rates compare?</h3>
                    <p data-testid="series-about-pricing-summary">{priceComparison.join(' ')}</p>
                  </>
                )}
                {editorialGuides.length > 0 && (
                  <p className="detail-note" data-testid="series-editorial-guides">
                    Price guides and comparisons:{' '}
                    {editorialGuides.map((guide, index) => (
                      <Fragment key={guide.href}>
                        {index > 0 && ', '}
                        <a href={guide.href}>{guide.label}</a>
                      </Fragment>
                    ))}
                    .
                  </p>
                )}
                {!retired && (
                  <p>
                    The table shows the supported settings and published billing units. The price
                    details include the provider&apos;s billing terms and source. Latency
                    percentiles and technical success rates use this installation&apos;s
                    observations. Missing measurements remain unknown, and generation success is not
                    provider uptime.
                  </p>
                )}
                <SeriesWalkthroughCallout firstFrameModelIds={firstFrameModelIds} />
                <div className="series-license-list">
                  {models.map((model) => (
                    <div key={model.id}>
                      <strong>
                        <ModelIcon modelId={model.id} size={16} inline />
                        {model.name}
                      </strong>
                      <span>{model.license}</span>
                      <a href={model.source.url} target="_blank" rel="noreferrer">
                        Source ↗
                      </a>
                    </div>
                  ))}
                </div>
                {providerSiblings.length > 0 && (
                  <>
                    <h3>More models from {modelProvider.name}</h3>
                    <ul className="operation-tags">
                      {providerSiblings.map((sibling) => (
                        <li key={sibling.id}>
                          <a href={`/${sibling.id}`}>{sibling.name}</a>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {sameModalityPeers.length > 0 && (
                  <>
                    <h3>Compare other {modalityHeadingLabel(first.modality)} models</h3>
                    <ul className="operation-tags">
                      {sameModalityPeers.map((peer) => (
                        <li key={peer.id}>
                          <a href={`/${peer.id}`}>{peer.name}</a>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                <p className="detail-note">
                  Latest catalog source check: {seriesReviewDate(series)}. Documented offerings are
                  not live-verification claims. Published prices retain their own units; missing
                  prices and measurements remain unknown.
                </p>
              </section>
            </div>
          </div>
          <SeriesMobileStickyBar />
        </SeriesPricing>
      </main>
      <Footer />
    </>
  );
}
