import type { Metadata } from 'next';
import { getModel, getSeriesForModel } from '@media-router/catalog';
import { lifecycleLabel, operationLabel } from '@media-router/contracts';
import { exampleSlug, getCuratedExamples } from '../example-library';
import { playgroundHref } from '../links';
import { JsonLd, examplesHubMetadata, examplesHubStructuredData } from '../seo';
import { Footer, SiteHeader } from '../ui';
import { ExamplesHub, type CuratedExampleCardItem } from './examples-hub';
import styles from './examples.module.css';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return examplesHubMetadata();
}

function buildExcerpt(prompt?: string): string | null {
  const trimmed = prompt?.trim();
  if (!trimmed) return null;
  const collapsed = trimmed.replace(/\s+/g, ' ');
  if (collapsed.length <= 185) return collapsed;
  const candidate = collapsed.slice(0, 184);
  const boundary = candidate.lastIndexOf(' ');
  const cut = boundary >= 110 ? candidate.slice(0, boundary) : candidate;
  return `${cut.trimEnd()}…`;
}

export default async function ExamplesPage() {
  const examples = await getCuratedExamples();
  const items: CuratedExampleCardItem[] = examples.map((example) => {
    const model = getModel(example.modelId);
    const series = getSeriesForModel(example.modelId);
    return {
      slug: exampleSlug(example),
      id: example.id,
      title: example.title,
      kind: example.kind,
      modelId: example.modelId,
      modelName: model?.name ?? example.modelId,
      ...(model?.lifecycle ? { lifecycleLabel: lifecycleLabel(model.lifecycle) } : {}),
      seriesId: series?.id ?? null,
      seriesName: series?.name ?? null,
      operation: example.operation,
      operationLabel: operationLabel(example.operation),
      settings: example.settings,
      src: example.src,
      thumbnail: example.thumbnail,
      preview: example.preview,
      portrait: example.portrait,
      waveform: example.waveform,
      license: example.license,
      promptExcerpt: buildExcerpt(example.prompt),
      playgroundHref: `${playgroundHref(example.modelId, undefined, example.operation)}&example=${encodeURIComponent(example.id)}`,
    };
  });

  const videoCount = items.filter((item) => item.kind === 'video').length;
  const imageCount = items.filter((item) => item.kind === 'image').length;
  const audioCount = items.filter((item) => item.kind === 'audio').length;
  const threeDCount = items.filter((item) => item.kind === '3d').length;

  return (
    <>
      <JsonLd data={examplesHubStructuredData(examples)} />
      <SiteHeader active="examples" />
      <main className={`${styles.page} page-width`}>
        <nav className="page-breadcrumb" aria-label="Breadcrumb">
          <a href="/">Home</a>
          <span>/</span>
          <span>Examples</span>
        </nav>

        <header className={styles.hero}>
          <div className={styles.heroCopy}>
            <span className="eyebrow">CURATED FIRST-PARTY SHOWCASE</span>
            <h1>AI Video, Image, Audio &amp; 3D Examples &amp; Prompts</h1>
            <p>
              Inspect curated first-party model outputs with exact prompts, resolutions, aspect
              ratios, durations, and interactive 3D meshes — then test any prompt in the Playground
              or compare source-linked API &amp; MCP pricing across providers.
            </p>
          </div>
          {items.length > 0 && (
            <div className={styles.heroStats} aria-label="Curated example counts">
              <div className={styles.statChip}>
                <strong>{items.length}</strong>
                <span>Total</span>
              </div>
              {videoCount > 0 && (
                <div className={styles.statChip}>
                  <strong>{videoCount}</strong>
                  <span>Video</span>
                </div>
              )}
              {imageCount > 0 && (
                <div className={styles.statChip}>
                  <strong>{imageCount}</strong>
                  <span>Image</span>
                </div>
              )}
              {audioCount > 0 && (
                <div className={styles.statChip}>
                  <strong>{audioCount}</strong>
                  <span>Audio</span>
                </div>
              )}
              {threeDCount > 0 && (
                <div className={styles.statChip}>
                  <strong>{threeDCount}</strong>
                  <span>3D</span>
                </div>
              )}
            </div>
          )}
        </header>

        <ExamplesHub items={items} />

        <p className={styles.privacyNote}>
          Every output listed here is a curated first-party example. User generations on OpenGen
          always remain private to their owning workspace. Looking for model routes and tariffs?{' '}
          <a href="/models">Explore the full model catalog</a> or{' '}
          <a href="/docs">read the API &amp; MCP documentation</a>.
        </p>
      </main>
      <Footer />
    </>
  );
}
