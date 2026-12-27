import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  catalog,
  modelProviders,
  getModelProvider,
  getModelProviderModels,
  getModelProviderPreviewSeries,
  getModelProviderSeries,
  isListedSeries,
} from '@media-router/catalog';
import { isRetired } from '@media-router/contracts/route-helpers';
import { ProviderIcon } from '../brand-icons';
import { previewMediaBaseUrl } from '../preview-media-url';
import { PreviewModelCards, toPreviewModelCardItem } from '../preview-model-cards';
import { Footer, Icon, SiteHeader } from '../ui';
import { SeriesCards } from '../provider-cards';
import { JsonLd, providerMetadata, providerStructuredData } from '../seo';
import previewStyles from '../preview-model-page.module.css';

type Props = { params: Promise<{ provider: string }> };
// The model cards follow scheduled supplier prices.
export const revalidate = 3600;

export function generateStaticParams() {
  return modelProviders.map((provider) => ({ provider: provider.id }));
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const provider = getModelProvider((await params).provider);
  if (!provider)
    return { title: 'Page Not Found | OpenGen', robots: { index: false, follow: false } };
  return providerMetadata(provider);
}
export default async function ProviderPage({ params }: Props) {
  const provider = getModelProvider((await params).provider);
  if (!provider) notFound();
  const series = getModelProviderSeries(provider.id).filter(isListedSeries);
  const previewSeries = getModelProviderPreviewSeries(provider.id);
  const previewCards = previewSeries.map((item) => toPreviewModelCardItem(item, provider.name));
  const models = getModelProviderModels(provider.id).filter((model) => !isRetired(model));
  const modelIds = new Set(models.map((model) => model.id));
  const routes = catalog.routes.filter(
    (route) => route.status !== 'retired' && modelIds.has(route.modelId),
  );
  const parent = provider.parentProviderId
    ? getModelProvider(provider.parentProviderId)
    : undefined;
  return (
    <>
      <JsonLd data={providerStructuredData(provider)} />
      <SiteHeader active="providers" />
      <main className="directory-page page-width">
        <div className="page-breadcrumb">
          <a href="/models">Models</a>
          <span>/</span>
          <span>{provider.name}</span>
        </div>
        <header className="provider-hero">
          <div>
            <div className="hero-kicker">
              <span className="status-dot" /> MODEL PROVIDER
              {parent && (
                <>
                  <span>/</span>
                  <a className="hero-kicker-provider" href={`/${parent.id}`}>
                    <ProviderIcon
                      providerId={parent.id}
                      fallback={parent.name.slice(0, 1)}
                      size={14}
                    />
                    <span>{parent.name}</span>
                  </a>
                </>
              )}
            </div>
            <div className="provider-hero-heading">
              <span className="provider-hero-mark" aria-hidden="true">
                <ProviderIcon
                  providerId={provider.id}
                  fallback={provider.name.slice(0, 1)}
                  size={30}
                />
              </span>
              <h1>{provider.name}</h1>
            </div>
            <p>{provider.description}</p>
            <p>
              Compare {series.length} model series, {models.length} exact variants and{' '}
              {routes.length} documented regional provider routes on OpenGen.
            </p>
            <a className="text-link" href={provider.website} target="_blank" rel="noreferrer">
              Provider website <Icon name="external" size={14} />
            </a>
          </div>
          <div className="provider-stats">
            <div>
              <strong>{series.length}</strong>
              <span>model series</span>
            </div>
            <div>
              <strong>{models.length}</strong>
              <span>exact variants</span>
            </div>
            <div>
              <strong>{routes.length}</strong>
              <span>provider routes</span>
            </div>
          </div>
        </header>
        <div className="directory-section-title">
          <div>
            <span className="eyebrow">THE MODEL COLLECTION</span>
            <h2>Models by {provider.name}</h2>
          </div>
          <p>Open a series to compare every variant and regional provider.</p>
        </div>
        <SeriesCards series={series} />
        {previewCards.length > 0 && (
          <section className={previewStyles.previewShelf} aria-labelledby="provider-previews-title">
            <div className="directory-section-title">
              <div>
                <span className="eyebrow">UPCOMING PREVIEW</span>
                <h2 id="provider-previews-title">Preview models by {provider.name}</h2>
              </div>
              <p>Curated pre-launch showcases. Public API endpoints and pricing coming soon.</p>
            </div>
            <PreviewModelCards items={previewCards} mediaBaseUrl={previewMediaBaseUrl()} />
          </section>
        )}
        <p className="collection-note">
          Provider attribution is separate from hosting. Derivatives stay in their original model
          series with the team that created each variant clearly named.
        </p>
      </main>
      <Footer />
    </>
  );
}
