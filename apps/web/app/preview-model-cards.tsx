import type { PreviewModelSeries } from '@media-router/contracts';
import { ProviderIcon } from './brand-icons';
import { previewMediaBaseUrl, resolvePreviewMediaUrl } from './preview-media-url';
import { Icon } from './ui';
import styles from './preview-model-page.module.css';

function modalityLabel(modality: PreviewModelSeries['modality']): string {
  if (modality === 'video') return 'Video';
  if (modality === 'audio') return 'Audio';
  if (modality === '3d') return '3D';
  if (modality === 'world') return 'World';
  return 'Image';
}

export interface PreviewModelCardItem {
  id: string;
  providerId: string;
  providerName: string;
  name: string;
  badgeLabel: string;
  modality: PreviewModelSeries['modality'];
  tagline: string;
  showcaseCount: number;
  maxDurationSec: number;
  featuredPosterWebpPath: string;
  featuredPosterAvifPath?: string;
  featuredAlt: string;
}

export function toPreviewModelCardItem(
  preview: PreviewModelSeries,
  providerName: string,
): PreviewModelCardItem {
  const featured =
    preview.showcase.find((clip) => clip.slug === preview.featuredCaseSlug) ?? preview.showcase[0]!;
  const maxDurationSec = Math.max(...preview.showcase.map((clip) => clip.durationSec));
  return {
    id: preview.id,
    providerId: preview.providerId,
    providerName,
    name: preview.name,
    badgeLabel: preview.badgeLabel,
    modality: preview.modality,
    tagline: preview.tagline,
    showcaseCount: preview.showcase.length,
    maxDurationSec,
    featuredPosterWebpPath: featured.posterWebpPath,
    featuredPosterAvifPath: featured.posterAvifPath,
    featuredAlt: `${preview.name} preview still — ${featured.title}`,
  };
}

export function PreviewModelCards({
  items,
  mediaBaseUrl,
}: {
  items: readonly PreviewModelCardItem[];
  mediaBaseUrl?: string;
}) {
  if (!items.length) return null;
  const baseUrl = mediaBaseUrl ?? previewMediaBaseUrl();

  return (
    <div className={styles.previewCardsGrid} data-testid="preview-model-cards">
      {items.map((item) => {
        const posterWebp = resolvePreviewMediaUrl(item.featuredPosterWebpPath, baseUrl);
        const posterAvif = item.featuredPosterAvifPath
          ? resolvePreviewMediaUrl(item.featuredPosterAvifPath, baseUrl)
          : null;

        return (
          <article
            key={item.id}
            className={styles.previewCatalogCard}
            data-testid="preview-model-card"
            data-preview-id={item.id}
            data-media={item.modality}
          >
            <a
              className={styles.previewCardMedia}
              href={`/${item.id}`}
              aria-label={`Watch ${item.name} showcase`}
            >
              <picture>
                {posterAvif && <source srcSet={posterAvif} type="image/avif" />}
                <img src={posterWebp} alt={item.featuredAlt} loading="lazy" decoding="async" />
              </picture>
            </a>
            <div className={styles.previewCardBody}>
              <div className={styles.previewCardTop}>
                <a className={styles.previewCardProvider} href={`/${item.providerId}`}>
                  <ProviderIcon
                    providerId={item.providerId}
                    fallback={item.providerName.slice(0, 1)}
                    size={14}
                  />
                  <span>{item.providerName}</span>
                </a>
                <span className={styles.previewBadge}>{item.badgeLabel}</span>
                <span className={styles.comingSoonPill}>API coming soon</span>
                <span className="modality-tag">{modalityLabel(item.modality)}</span>
              </div>
              <h3 className={styles.previewCardTitle}>
                <a href={`/${item.id}`}>
                  {item.name}
                  <Icon name="arrow" size={17} />
                </a>
              </h3>
              <p className={styles.previewCardDesc}>{item.tagline}</p>
              <div className={styles.previewCardFoot}>
                <span>
                  {item.showcaseCount} showcase clips · up to {Math.round(item.maxDurationSec)}s ·
                  Pricing TBA
                </span>
                <a className={styles.previewCardCta} href={`/${item.id}`}>
                  Watch showcase <Icon name="arrow" size={14} />
                </a>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
