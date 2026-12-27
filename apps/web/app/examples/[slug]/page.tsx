import { ExampleText } from '../../example-viewer';
import { Fragment } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { catalog, getModel, getModelProvider, getSeriesForModel } from '@media-router/catalog';
import { isRetired, lifecycleLabel, operationLabel } from '@media-router/contracts';
import { LifecycleNotice } from '../../audio-capabilities';
import { ModelIcon } from '../../brand-icons';
import {
  exampleSlug,
  findCuratedExampleBySlug,
  findCuratedExampleBySlugAsync,
  getCuratedExamples,
  parseExampleSettings,
  type GalleryExample,
} from '../../example-library';
import { ExampleMedia, ExampleThumbnail } from '../../gallery-media';
import { playgroundHref } from '../../links';
import { replacementLinks } from '../../model-replacements';
import { buildSeriesPricingSummary } from '../../series-pricing-summary';
import { JsonLd, exampleDetailStructuredData, exampleMetadata } from '../../seo';
import { Footer, Icon, SiteHeader } from '../../ui';
import styles from '../examples.module.css';

export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const example = await findCuratedExampleBySlugAsync(slug);
  if (!example) {
    return {
      title: 'Example Not Found | OpenGen',
      robots: { index: false, follow: false },
    };
  }
  const hasMarkdownTwin = Boolean(findCuratedExampleBySlug(exampleSlug(example)));
  return exampleMetadata(example, { hasMarkdownTwin });
}

function selectRelatedExamples(
  current: GalleryExample,
  allExamples: readonly GalleryExample[],
  seriesModelIds: ReadonlySet<string>,
  limit = 6,
): GalleryExample[] {
  const others = allExamples.filter((item) => item.id !== current.id);
  const sameSeries = others.filter((item) => seriesModelIds.has(item.modelId));
  const sameModality = others.filter(
    (item) => !seriesModelIds.has(item.modelId) && item.kind === current.kind,
  );
  return [...sameSeries, ...sameModality].slice(0, limit);
}

export default async function ExampleDetailPage({ params }: Props) {
  const { slug } = await params;
  const example = await findCuratedExampleBySlugAsync(slug);
  if (!example) notFound();

  const canonicalSlug = exampleSlug(example);
  const hasMarkdownTwin = Boolean(findCuratedExampleBySlug(canonicalSlug));
  const model = getModel(example.modelId);
  const series = getSeriesForModel(example.modelId);
  const provider = series ? getModelProvider(series.providerId) : undefined;
  const pricingSummary = series ? buildSeriesPricingSummary(series) : undefined;
  const parsed = parseExampleSettings(example.settings);
  const modelName = model?.name ?? example.modelId;
  const retired = Boolean(model && isRetired(model));
  const replacements = model ? replacementLinks(model, 'page') : [];
  const seriesName = series?.name ?? modelName;
  const opLabel = operationLabel(example.operation);
  const prompt = (example.prompt ?? example.script)?.trim();
  const tryHref = `${playgroundHref(example.modelId, undefined, example.operation)}&example=${encodeURIComponent(example.id)}`;

  const allExamples = await getCuratedExamples();
  const related = selectRelatedExamples(
    example,
    allExamples,
    new Set(series?.modelIds ?? [example.modelId]),
  );

  return (
    <>
      <JsonLd data={exampleDetailStructuredData(example)} />
      <SiteHeader active="examples" />
      <main className={`${styles.page} page-width`}>
        <nav className="page-breadcrumb" aria-label="Breadcrumb">
          <a href="/">Home</a>
          <span>/</span>
          <a href="/examples">Examples</a>
          <span>/</span>
          <span>{example.title}</span>
        </nav>

        <header className={styles.detailHeader}>
          <div className={styles.detailKicker}>
            <span className={styles.modalityBadge}>{example.kind}</span>
            <span className={styles.modalityBadge}>{opLabel}</span>
            <span className="eyebrow">CURATED FIRST-PARTY EXAMPLE</span>
          </div>
          <h1>{example.title}</h1>
          <div className={styles.detailSubline}>
            <span className={styles.cardModelIdentity}>
              <ModelIcon modelId={example.modelId} size={18} />
              <span>{modelName}</span>
            </span>
            <code>{example.modelId}</code>
            <span>{example.settings}</span>
          </div>
        </header>

        <div className={styles.detailGrid}>
          <div>
            <div className={styles.stageCard}>
              <ExampleMedia example={example} />
            </div>

            {prompt ? (
              <ExampleText
                heading
                text={prompt}
                kind={example.kind === 'audio' || !example.prompt ? 'script' : 'prompt'}
                code={!example.prompt}
              />
            ) : (
              <p className={styles.promptText}>
                This curated example demonstrates a prompt-free {opLabel.toLowerCase()} preset using
                the exact settings listed alongside the output.
              </p>
            )}
          </div>

          <aside className={styles.sidebarCard} aria-label="Example actions and settings">
            <div className={styles.ctaStack}>
              {model && !retired && <LifecycleNotice model={model} replacements={replacements} />}
              {retired ? (
                <p className={styles.priceHint} role="note">
                  Made with {modelName}, which is now retired.
                  {replacements.length > 0 && ' Use instead: '}
                  {replacements.map(({ id, name, href }, i) => (
                    <Fragment key={id}>
                      {i > 0 && ', '}
                      <a href={href}>{name}</a>
                    </Fragment>
                  ))}
                </p>
              ) : (
                <a href={tryHref} className={styles.primaryCta} rel="nofollow">
                  {example.script ? 'Try this script' : 'Try this prompt'} in Playground{' '}
                  <Icon name="arrow" size={15} />
                </a>
              )}
              {series && !pricingSummary?.retired && (
                <a href={`/${series.id}`} className={styles.secondaryCta}>
                  Compare {seriesName} API &amp; MCP pricing <Icon name="arrow" size={15} />
                </a>
              )}
              {pricingSummary?.lowest?.compactUnitPrice && (
                <p className={styles.priceHint}>
                  Published {seriesName} routes start from{' '}
                  <strong>{pricingSummary.lowest.compactUnitPrice}</strong> (source-linked,
                  pay-as-you-go).
                </p>
              )}
            </div>

            <h2 className={styles.specHeading}>Exact Settings &amp; Model Details</h2>
            <dl className={styles.specList}>
              <div className={styles.specRow}>
                <dt>Variant</dt>
                <dd>
                  {modelName} <code>{example.modelId}</code>
                </dd>
              </div>
              {series && (
                <div className={styles.specRow}>
                  <dt>Model series</dt>
                  <dd>
                    <a href={`/${series.id}`}>{series.name}</a>
                  </dd>
                </div>
              )}
              {provider && (
                <div className={styles.specRow}>
                  <dt>Provider</dt>
                  <dd>
                    <a href={`/${provider.id}`}>{provider.name}</a>
                  </dd>
                </div>
              )}
              <div className={styles.specRow}>
                <dt>Operation</dt>
                <dd>
                  <a href={`/docs/guides/${example.operation}`}>{opLabel}</a>
                </dd>
              </div>
              {parsed.resolution && (
                <div className={styles.specRow}>
                  <dt>Resolution</dt>
                  <dd>{parsed.resolution}</dd>
                </div>
              )}
              {parsed.aspectRatio && (
                <div className={styles.specRow}>
                  <dt>Aspect ratio</dt>
                  <dd>{parsed.aspectRatio}</dd>
                </div>
              )}
              {parsed.duration && (
                <div className={styles.specRow}>
                  <dt>Duration</dt>
                  <dd>{parsed.duration}</dd>
                </div>
              )}
              {parsed.audio && (
                <div className={styles.specRow}>
                  <dt>Audio</dt>
                  <dd>{parsed.audio}</dd>
                </div>
              )}
              <div className={styles.specRow}>
                <dt>Settings</dt>
                <dd>{example.settings}</dd>
              </div>
              {(example.license ||
                (model?.license && /by-nc|non-?commercial/i.test(model.license))) && (
                <div className={styles.specRow}>
                  <dt>License</dt>
                  <dd data-testid="example-detail-license">
                    {example.license ?? `${model!.license} — non-commercial research only`}
                  </dd>
                </div>
              )}
              {example.source && (
                <div className={styles.specRow}>
                  <dt>Source credit</dt>
                  <dd>
                    <a href={example.source.url} target="_blank" rel="noreferrer">
                      {example.source.label} <Icon name="external" size={12} />
                    </a>
                  </dd>
                </div>
              )}
            </dl>

            <div className={styles.utilityLinks}>
              {hasMarkdownTwin && <a href={`/examples/${canonicalSlug}.md`}>View Markdown (.md)</a>}
              <a href="/examples">All curated examples</a>
            </div>
          </aside>
        </div>

        {related.length > 0 && (
          <section className={styles.relatedSection} aria-labelledby="related-examples-heading">
            <div className={styles.relatedHeader}>
              <h2 id="related-examples-heading">Related curated {example.kind} examples</h2>
              <a href="/examples">Browse all examples →</a>
            </div>
            <div className={styles.grid}>
              {related.map((item) => {
                const relSlug = exampleSlug(item);
                const relModel = getModel(item.modelId);
                return (
                  <article key={item.id} className={styles.card} data-kind={item.kind}>
                    <a
                      href={`/examples/${relSlug}`}
                      className={styles.cardMedia}
                      aria-label={`View example · ${item.title}`}
                    >
                      <span className={styles.cardMediaBadge}>
                        {operationLabel(item.operation)}
                      </span>
                      <ExampleThumbnail example={item} />
                    </a>
                    <div className={styles.cardBody}>
                      <div className={styles.cardModelRow}>
                        <span className={styles.cardModelIdentity}>
                          <ModelIcon modelId={item.modelId} size={15} />
                          <span>{relModel?.name ?? item.modelId}</span>
                        </span>
                        {relModel?.lifecycle && <span>{lifecycleLabel(relModel.lifecycle)}</span>}
                        <span className={styles.cardSettings}>{item.settings}</span>
                      </div>
                      <h3 className={styles.cardTitle}>
                        <a href={`/examples/${relSlug}`}>{item.title}</a>
                      </h3>
                      <div className={styles.cardActions}>
                        <a href={`/examples/${relSlug}`} className={styles.cardPrimaryLink}>
                          View prompt &amp; settings <Icon name="arrow" size={14} />
                        </a>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        <p className={styles.privacyNote}>
          Curated first-party showcase output only. All user generations on OpenGen remain private
          to their owning workspace.{' '}
          {series && !pricingSummary?.retired ? (
            <>
              Compare providers and regional pricing on the{' '}
              <a href={`/${series.id}`}>{series.name} series page</a>.
            </>
          ) : (
            <a href="/models">Explore the full model catalog</a>
          )}
        </p>
      </main>
      <Footer />
    </>
  );
}
