import { getModelProvider, getSeries } from '@media-router/catalog';
import type { ModelProvider, ModelSeries, PreviewModelSeries } from '@media-router/contracts';
import { buildPreviewModelAgentPrompt } from '@media-router/docs';
import { webEdition } from '@opengen/web-edition';
import { ProviderIcon } from './brand-icons';
import { AgentPromptBox } from './docs/agent-prompt-box';
import { previewMediaBaseUrl } from './preview-media-url';
import { PreviewShowcaseGallery } from './preview-showcase-gallery';
import { SeriesCards } from './provider-cards';
import { JsonLd, previewSeriesStructuredData } from './seo';
import { CopyButton, Footer, Icon, SiteHeader } from './ui';
import styles from './preview-model-page.module.css';

export function PreviewModelPage({
  preview,
  modelProvider,
}: {
  preview: PreviewModelSeries;
  modelProvider: ModelProvider;
}) {
  const mediaBaseUrl = previewMediaBaseUrl();
  const maxDurationSec = Math.max(...preview.showcase.map((clip) => clip.durationSec));
  const relatedSeries: ModelSeries[] = preview.relatedSeriesIds.flatMap((id) => {
    const found = getSeries(id);
    return found ? [found] : [];
  });
  const notifyHref = webEdition.features.feedback
    ? `/feedback?kind=catalog-request&category=missing-model&model=${encodeURIComponent(preview.id)}`
    : '/contact';
  const agentPrompt = buildPreviewModelAgentPrompt(preview, '{{ORIGIN}}');
  const primaryRelated = relatedSeries[0];
  const secondaryRelated = relatedSeries[1];

  return (
    <>
      <JsonLd data={previewSeriesStructuredData(preview, modelProvider)} />
      <SiteHeader active="catalog" />
      <main
        className={`series-page page-width ${styles.page}`}
        data-media={preview.modality}
        data-preview-model={preview.id}
      >
        <div className="page-breadcrumb">
          <a href="/models">Models</a>
          <span>/</span>
          <a href={`/${modelProvider.id}`}>{modelProvider.name}</a>
          <span>/</span>
          <span>{preview.name}</span>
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
              <span>/</span>
              <span className={styles.previewBadge}>{preview.badgeLabel}</span>
              <span className={styles.comingSoonPill}>API Coming Soon</span>
            </div>

            <div className="provider-hero-heading">
              <span className="provider-hero-mark series-hero-mark" aria-hidden="true">
                <ProviderIcon
                  providerId={modelProvider.id}
                  fallback={modelProvider.name.slice(0, 1)}
                  size={28}
                />
              </span>
              <h1>{preview.name}</h1>
            </div>

            <div className="series-canonical-id">
              <code>{preview.id}</code>
              <CopyButton text={preview.id} label="Copy preview ID" />
              <span className="series-meta-sep" aria-hidden="true">
                ·
              </span>
              <a
                className="series-source-link"
                href={preview.source.url}
                target="_blank"
                rel="noreferrer"
              >
                {modelProvider.name} website <Icon name="external" size={13} />
              </a>
            </div>

            <p>{preview.description}</p>

            <div
              className={styles.availabilityBanner}
              role="status"
              data-testid="preview-api-status"
            >
              <strong>API Coming Soon</strong>
              <span>{preview.availabilityNote}</span>
            </div>

            <div className={styles.heroActions}>
              <a className={styles.heroPrimaryCta} href={notifyHref}>
                <Icon name="bell" size={15} />
                <span>Request API launch access</span>
              </a>
              {primaryRelated && (
                <a className={styles.heroSecondaryCta} href={`/${primaryRelated.id}`}>
                  <span>Try {primaryRelated.name} now</span>
                  <Icon name="arrow" size={14} />
                </a>
              )}
              {secondaryRelated && (
                <a className={styles.heroGhostLink} href={`/${secondaryRelated.id}`}>
                  <span>Explore {secondaryRelated.name}</span>
                  <Icon name="arrow" size={13} />
                </a>
              )}
            </div>
          </div>

          <div className="provider-stats series-hero-stats">
            <div className="series-hero-stats-grid">
              <div>
                <strong>{preview.showcase.length}</strong>
                <span>curated clips</span>
              </div>
              <div>
                <strong>{Math.round(maxDurationSec)}s</strong>
                <span>max observed</span>
              </div>
              <div>
                <strong>TBA</strong>
                <span>API pricing</span>
              </div>
            </div>
            <div className={styles.statsFoot}>
              <span>Execution status</span>
              <strong>Preview · Coming Soon</strong>
            </div>
          </div>
        </header>

        <PreviewShowcaseGallery preview={preview} mediaBaseUrl={mediaBaseUrl} />

        {/* Observed Capabilities & Honest API Status */}
        <section
          className={styles.section}
          id="capabilities"
          aria-labelledby="capabilities-heading"
        >
          <div className={styles.sectionHeader}>
            <div>
              <span className="eyebrow">OBSERVED SPECIFICATIONS</span>
              <h2 id="capabilities-heading">Observed preview traits &amp; API status</h2>
            </div>
            <p className={styles.sectionSub}>
              Verified strictly from curated preview outputs. API parameters, regional endpoints,
              and micro-USD pricing will be documented once official routes launch.
            </p>
          </div>
          <div className={styles.specTableWrap}>
            <table className={styles.specTable}>
              <tbody>
                {preview.observedCapabilities.map((spec) => (
                  <tr key={spec.label}>
                    <th scope="row">{spec.label}</th>
                    <td>
                      <span className={styles.specValue}>{spec.value}</span>
                      {spec.note && <span className={styles.specNote}>{spec.note}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Agent Prompt Box */}
        <section className={styles.section} id="agent-guidance" aria-labelledby="agent-heading">
          <div className={styles.sectionHeader}>
            <div>
              <span className="eyebrow">FOR AI AGENTS &amp; DEVELOPERS</span>
              <h2 id="agent-heading">Machine-readable preview summary</h2>
            </div>
            <p className={styles.sectionSub}>
              Share with coding agents so they know {preview.id} is preview-only and route live
              requests to executable models instead.
            </p>
          </div>
          <AgentPromptBox
            prompt={agentPrompt}
            markdownUrl={`/${preview.id}.md`}
            label={`${preview.name} agent prompt`}
          />
        </section>

        {/* Live Alternatives Today */}
        {relatedSeries.length > 0 && (
          <section className={styles.section} id="live-alternatives" aria-labelledby="live-heading">
            <div className={styles.sectionHeader}>
              <div>
                <span className="eyebrow">LIVE ON OPENGEN TODAY</span>
                <h2 id="live-heading">Run live {modelProvider.name} models now</h2>
              </div>
              <p className={styles.sectionSub}>
                Need production video or image APIs immediately? Compare regional providers, live
                pricing, and MCP tools for {modelProvider.name}’s active series.
              </p>
            </div>
            <SeriesCards series={relatedSeries} />
          </section>
        )}

        <p className="collection-note">
          Preview showcase reviewed {preview.source.checkedAt}. Preview pages document pre-launch
          model outputs only and do not imply live API availability, SLA, or final release pricing.{' '}
          <a href={`/${modelProvider.id}`}>View all {modelProvider.name} models</a>.
        </p>
      </main>
      <Footer />
    </>
  );
}

export function resolvePreviewProvider(providerId: string): ModelProvider | undefined {
  return getModelProvider(providerId);
}
