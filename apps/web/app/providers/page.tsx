import type { Metadata } from 'next';
import {
  modelProviders,
  getModelProviderModels,
  getModelProviderSeries,
  isListedSeries,
} from '@media-router/catalog';
import { isRetired } from '@media-router/contracts/route-helpers';
import { ProviderIcon } from '../brand-icons';
import { Footer, Icon, SiteHeader } from '../ui';
import { JsonLd, providerDirectoryStructuredData, pageMetadata } from '../seo';

// The counts change when a model shuts down.
export const revalidate = 3600;

export const metadata: Metadata = pageMetadata({
  title: 'AI Model Providers & Generation API Directory | OpenGen',
  description:
    'Browse image, video, audio, 3D, and world model providers on OpenGen. Explore model series, exact variants, and independently listed regional API routes.',
  path: '/providers',
  markdownPath: '/providers.md',
});

export default function ProvidersPage() {
  return (
    <>
      <JsonLd data={providerDirectoryStructuredData()} />
      <SiteHeader active="providers" />
      <main className="directory-page page-width">
        <header className="directory-hero">
          <span className="hero-kicker">
            <span className="status-dot" /> THE MODEL PROVIDERS
          </span>
          <h1>
            Providers. <br />
            <span>Models. Possibilities.</span>
          </h1>
          <p>
            Explore each provider’s model series. Compare the variants and regional routes behind
            every generation.
          </p>
        </header>
        <div className="provider-directory-grid">
          {modelProviders.map((provider) => (
            <article className="provider-directory-card" key={provider.id}>
              <a href={`/${provider.id}`}>
                <span className="provider-monogram" aria-hidden="true">
                  <ProviderIcon
                    providerId={provider.id}
                    fallback={provider.name.slice(0, 1)}
                    size={22}
                  />
                </span>
                <h2>{provider.name}</h2>
                <p>{provider.description}</p>
                <div>
                  <span>
                    {getModelProviderSeries(provider.id).filter(isListedSeries).length} series
                  </span>
                  <span>
                    {
                      getModelProviderModels(provider.id).filter((model) => !isRetired(model))
                        .length
                    }{' '}
                    variants
                  </span>
                  <Icon name="arrow" size={17} />
                </div>
              </a>
            </article>
          ))}
        </div>
      </main>
      <Footer />
    </>
  );
}
