'use client';
import { useEffect, useRef, useState } from 'react';
import type { SkillShowcaseExample } from '../edition-contract';
import { watchPath, composerPath, sourceMetric, lengthLabel } from './example-paths';
import { ComparisonPreview } from './comparison-preview';
import { platformLabel, sharedExampleDuration, formatHandle } from './comparison-format';
import styles from './skills-playground.module.css';

function OriginalCount({ example }: { example: SkillShowcaseExample }) {
  const metric = sourceMetric(example);
  if (!metric) return null;
  return (
    <span className={styles.originalCount} aria-label={metric.description}>
      <svg
        width="12"
        height="12"
        viewBox="0 0 20 20"
        stroke="currentColor"
        fill="none"
        strokeWidth="1.7"
        aria-hidden="true"
      >
        <path d="M1 10s3.2-6.1 9-6.1 9 6.1 9 6.1-3.2 6.1-9 6.1S1 10 1 10Z" />
        <circle cx="10" cy="10" r="2.8" />
      </svg>
      {metric.short}
    </span>
  );
}

function ExpandCornersSvg() {
  return (
    <svg
      className={styles.tileExpandIcon}
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M2 7V2h5m6 0h5v5m0 6v5h-5m-6 0H2v-5" />
    </svg>
  );
}

export interface ReelItem {
  readonly key: string;
  readonly example: SkillShowcaseExample;
  readonly isClone: boolean;
}

// Preserve the existing two-row reel. Each public example has a crawlable page.
// Decorative repeat tiles stay out of the tab order and load only as they approach.
export function ComparisonMasonryTile({
  item,
  onOpenDetail,
  onUseBrief,
  immediate,
  allowMotion,
  vertical = false,
  disabled = false,
}: {
  item: ReelItem;
  onOpenDetail: (example: SkillShowcaseExample) => void;
  onUseBrief?: (example: SkillShowcaseExample) => void;
  immediate: boolean;
  allowMotion: boolean;
  vertical?: boolean;
  disabled?: boolean;
}) {
  const { example: ex, isClone } = item;
  const aspect = ex.source.aspectRatio;
  const metric = sourceMetric(ex);
  const el = useRef<HTMLElement>(null);
  const [near, setNear] = useState(immediate || vertical);
  const tag = ex.source.platform === 'direct' ? null : platformLabel(ex.source.platform);
  useEffect(() => {
    const tile = el.current;
    if (!tile || near) return;
    if (!('IntersectionObserver' in window)) {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setNear(true);
          observer.disconnect();
        }
      },
      { root: tile.parentElement?.parentElement, rootMargin: '0px 110px' },
    );
    observer.observe(tile);
    return () => observer.disconnect();
  }, [near]);
  return (
    <article
      className={styles.masonryCard}
      data-aspect={aspect}
      id={isClone ? undefined : 'example-' + ex.id}
      ref={el}
      aria-hidden={isClone ? 'true' : undefined}
    >
      <div className={styles.masonryTile} data-duration-seconds={sharedExampleDuration(ex)}>
        <button
          type="button"
          className={styles.tileCoverBtn}
          tabIndex={isClone ? -1 : 0}
          aria-haspopup="dialog"
          disabled={disabled}
          aria-label={
            onUseBrief || vertical
              ? 'Play original and ' + ex.title + (metric ? ' · ' + metric.description : '')
              : 'Inspect side-by-side comparison · Original' +
                (tag ? ' ' + tag : '') +
                ' · ' +
                ex.title
          }
          onClick={() => onOpenDetail(ex)}
        >
          <div className={styles.tileSplitGrid} data-aspect={aspect}>
            {(['source', 'result'] as const).map((kind) => {
              const original = kind === 'source';
              const poster = original ? ex.media.originalPosterUrl : ex.media.replicaPosterUrl;
              return (
                <div key={kind} className={styles.tileHalf}>
                  {near && (
                    <img
                      src={poster}
                      alt=""
                      loading={vertical && !immediate ? 'lazy' : 'eager'}
                      fetchPriority={immediate ? 'high' : 'low'}
                      decoding="async"
                      className={styles.tilePoster}
                    />
                  )}
                  {original ? (
                    <span className={styles.tileHalfPill} data-platform={ex.source.platform}>
                      <span className={tag ? styles.tileHalfOrigPrefix : undefined}>
                        Original{tag ? ' · ' : ''}
                      </span>
                      {tag && <span className={styles.tileHalfPlatform}>{tag}</span>}
                      <OriginalCount example={ex} />
                    </span>
                  ) : (
                    <span className={styles.tileHalfPillAccent} data-mode={ex.mode}>
                      OpenGen
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          {allowMotion && <ComparisonPreview example={ex} />}
          <ExpandCornersSvg />
        </button>
        <div className={styles.tileOverlay}>
          {onUseBrief || vertical ? (
            <>
              <div className={styles.tileIdentity}>
                <h3 className={styles.tileHeading}>
                  <a
                    className={styles.tileTitle}
                    href={watchPath(ex.id)}
                    tabIndex={isClone ? -1 : 0}
                    title={ex.title}
                  >
                    {ex.title}
                  </a>
                </h3>
                <div className={styles.hubFacts}>
                  <span>
                    {vertical && <span>{formatHandle(ex.source.authorHandle)} · </span>}
                    {lengthLabel(ex)} · {ex.workflow.shotCount} shots
                  </span>
                </div>
              </div>
              <a
                className={styles.hubUse}
                href={composerPath(ex.id)}
                tabIndex={isClone ? -1 : 0}
                aria-label={'Use example · ' + ex.title}
                onClick={(ev) => {
                  if (!onUseBrief || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
                  ev.preventDefault();
                  onUseBrief(ex);
                }}
              >
                Use <span aria-hidden="true">example →</span>
              </a>
            </>
          ) : (
            <div className={styles.tileIdentity}>
              <strong className={styles.tileTitle}>{ex.title}</strong>
              <span className={styles.tileMeta}>
                {formatHandle(ex.source.authorHandle)} · {lengthLabel(ex)} · {aspect}
              </span>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
