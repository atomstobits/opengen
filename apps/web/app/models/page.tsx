import type { Metadata } from 'next';
import {
  catalog,
  getModelProvider,
  listCollections,
  previewModelSeries,
} from '@media-router/catalog';
import { CopyForAgentButton } from '../agent-copy-button';
import { buildPrecomputedModelsCatalog } from '../catalog-slice';
import { ModelsCatalogView } from '../models-catalog-view';
import { previewMediaBaseUrl } from '../preview-media-url';
import { toPreviewModelCardItem } from '../preview-model-cards';
import { Footer, Icon, SiteHeader } from '../ui';
import { JsonLd, modelsDatasetStructuredData, modelsStructuredData, pageMetadata } from '../seo';
import styles from './page.module.css';

export const revalidate = 3600;

export const metadata: Metadata = pageMetadata({
  title: 'Image, Video, Audio, 3D & World API & MCP Pricing | OpenGen',
  description:
    'Browse AI image, video, audio, 3D & world model series — compare Seedance, Nano Banana, GPT Image, Kling, Tripo, Genie & ElevenLabs API & MCP pricing.',
  path: '/models',
  markdownPath: '/models.md',
});

export default function ModelsPage() {
  const precomputed = buildPrecomputedModelsCatalog(catalog, listCollections(catalog));
  const previewItems = previewModelSeries.map((item) =>
    toPreviewModelCardItem(item, getModelProvider(item.providerId)?.name ?? item.providerId),
  );
  return (
    <>
      <JsonLd data={modelsStructuredData()} />
      <JsonLd data={modelsDatasetStructuredData()} />
      <SiteHeader active="catalog" />
      <main className="models-page page-width">
        <header className="browse-page-heading">
          <div>
            <span className="eyebrow">THE MODEL CATALOG</span>
            <h1>AI image, video, audio, 3D &amp; world model catalog.</h1>
            <p>
              Explore image, video, audio, 3D, and interactive world models. Open a model to compare
              its variations, providers and regions.
            </p>
          </div>
          <div className={styles.headingActions}>
            <a className="button button-dark button-sm" href="/playground">
              Start creating <Icon name="arrow" size={14} />
            </a>
            <CopyForAgentButton variant="inline" className={styles.agentCta} />
          </div>
        </header>
        <ModelsCatalogView
          entries={precomputed.entries}
          collections={precomputed.collections}
          regions={precomputed.regions}
          previewItems={previewItems}
          previewMediaBaseUrl={previewMediaBaseUrl()}
          syncUrlParams
        />
        <p className="collection-note">
          Pricing and capabilities belong to each provider route. Original sources are linked on
          every model page; unmeasured performance remains unknown.
        </p>
      </main>
      <Footer />
    </>
  );
}
