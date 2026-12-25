'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import type { Operation, PreviewModelSeries, PreviewShowcaseCase } from '@media-router/contracts';
import { resolvePreviewMediaUrl } from '@media-router/catalog/preview-models';
import { CopyButton, Icon } from './ui';
import styles from './preview-model-page.module.css';

function formatOperation(op: Operation): string {
  switch (op) {
    case 'text-to-video':
      return 'Text → Video';
    case 'image-to-video':
      return 'Image → Video';
    case 'reference-to-video':
      return 'Reference → Video';
    case 'video-edit':
      return 'Video Edit';
    case 'video-extend':
      return 'Video Extend';
    case 'code-to-video':
      return 'Code → Video';
    case 'voice-design':
      return 'Voice design';
    case 'voice-cloning':
      return 'Voice cloning';
    case 'audio-separation':
      return 'Stem separation';
    case 'video-dubbing':
      return 'Video dubbing';
    case 'video-translation':
      return 'Video translation';
    case 'text-to-dialogue':
      return 'Dialogue';
    case 'image-to-audio':
      return 'Image → Audio';
    case 'text-to-image':
      return 'Text → Image';
    case 'image-edit':
      return 'Image Edit';
    case 'image-upscale':
      return 'Image Upscale';
    case 'background-remove':
      return 'Background Remove';
    case 'text-to-audio':
      return 'Text → Audio';
    case 'text-to-speech':
      return 'Text → Speech';
    case 'text-to-3d':
      return 'Text → 3D';
    case 'image-to-3d':
      return 'Image → 3D';
    case '3d-retexture':
      return '3D Retexture';
    case '3d-rig':
      return '3D Rig';
    case 'world-session':
      return 'World Session';
  }
}

function formatDuration(sec: number): string {
  const rounded = sec >= 10 ? sec.toFixed(1) : sec.toFixed(2);
  return `${rounded.replace(/\.0$/, '')}s`;
}

function CreatorAttribution({ clip }: { clip: PreviewShowcaseCase }) {
  const { creator } = clip;
  return (
    <div className={styles.creatorHandles}>
      <span>
        {creator.external ? 'Creator:' : 'Source:'} <strong>{creator.name}</strong>
      </span>
      {creator.handles?.map((handle) =>
        handle.url ? (
          <a
            key={`${handle.platform}:${handle.label}`}
            href={handle.url}
            target="_blank"
            rel="noreferrer"
          >
            {handle.platform}: {handle.label} ↗
          </a>
        ) : (
          <span key={`${handle.platform}:${handle.label}`}>
            {handle.platform}: {handle.label}
          </span>
        ),
      )}
    </div>
  );
}

function PromptAndInputsPanel({
  clip,
  mediaBaseUrl,
}: {
  clip: PreviewShowcaseCase;
  mediaBaseUrl: string;
}) {
  const inputs = clip.inputs ?? [];
  const hasRef = inputs.length > 0;
  const [promptCopied, setPromptCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const activeClipKey = `${clip.slug}\0${clip.prompt ?? ''}`;
  const latestClipKeyRef = useRef(activeClipKey);

  useEffect(() => {
    latestClipKeyRef.current = activeClipKey;
    setPromptCopied(false);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [activeClipKey]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handlePromptBoxClick = useCallback(async () => {
    const copiedPrompt = clip.prompt;
    const copiedClipKey = activeClipKey;
    if (!copiedPrompt) return;
    if (typeof window !== 'undefined' && window.getSelection()?.toString()) return;
    try {
      await navigator.clipboard.writeText(copiedPrompt);
      if (!mountedRef.current || latestClipKeyRef.current !== copiedClipKey) return;
      setPromptCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setPromptCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      /* Clipboard API unavailable; users can still select text manually. */
    }
  }, [activeClipKey, clip.prompt]);

  return (
    <div className={`${styles.promptDrawer} ${hasRef ? styles.promptDrawerWithRef : ''}`}>
      <div>
        <div className={styles.promptHeader}>
          <span className={styles.promptLabel}>
            {clip.prompt
              ? `Source Prompt (${clip.promptLanguage === 'zh' ? 'Chinese' : clip.promptLanguage === 'en' ? 'English' : 'Verbatim'})`
              : 'Source Prompt'}
          </span>
          {clip.prompt && (
            <CopyButton text={clip.prompt} label="Copy prompt" copiedExternal={promptCopied} />
          )}
        </div>
        {clip.prompt ? (
          <pre
            className={`${styles.promptBody} ${styles.promptBodyCopyable}`}
            data-copied={promptCopied ? 'true' : 'false'}
            title={promptCopied ? 'Copied prompt' : 'Click to copy prompt'}
            onClick={() => void handlePromptBoxClick()}
          >
            {clip.prompt}
          </pre>
        ) : (
          <p className={styles.promptBody}>
            Creator did not publish a text prompt for this showcase clip. Use the 480p Draft ↔ 1080p
            Upgraded switch above to inspect resolution fidelity and motion lock.
          </p>
        )}
      </div>
      {hasRef && (
        <div className={styles.refCard}>
          <span className={styles.promptLabel}>{inputs[0]!.role}</span>
          <div className={styles.refFrame}>
            <img
              src={resolvePreviewMediaUrl(inputs[0]!.webpPath, mediaBaseUrl)}
              alt={inputs[0]!.alt}
              loading="lazy"
              decoding="async"
            />
          </div>
          <span className={styles.refCaption}>{inputs[0]!.alt}</span>
        </div>
      )}
    </div>
  );
}

export function PreviewShowcaseGallery({
  preview,
  mediaBaseUrl,
}: {
  preview: PreviewModelSeries;
  mediaBaseUrl: string;
}) {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [featuredSlug, setFeaturedSlug] = useState<string>(preview.featuredCaseSlug);
  const [stagePlaying, setStagePlaying] = useState<boolean>(false);
  const [stageVideoActive, setStageVideoActive] = useState<boolean>(false);
  const [stageUseDraft, setStageUseDraft] = useState<boolean>(false);
  const [stagePromptOpen, setStagePromptOpen] = useState<boolean>(false);
  const [modalSlug, setModalSlug] = useState<string | null>(null);
  const [modalVideoActive, setModalVideoActive] = useState<boolean>(false);
  const [modalUseDraft, setModalUseDraft] = useState<boolean>(false);

  const stageVideoRef = useRef<HTMLVideoElement | null>(null);
  const modalVideoRef = useRef<HTMLVideoElement | null>(null);
  const videoPausedAtPointerDownRef = useRef<WeakMap<HTMLVideoElement, boolean>>(new WeakMap());
  const modalDialogRef = useRef<HTMLDialogElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const pendingSeekRef = useRef<{
    target: 'stage' | 'modal';
    slug: string;
    time: number;
  } | null>(null);

  const categoryById = useMemo(
    () => new Map(preview.categories.map((cat) => [cat.id, cat])),
    [preview.categories],
  );

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const clip of preview.showcase) {
      counts.set(clip.categoryId, (counts.get(clip.categoryId) ?? 0) + 1);
    }
    return counts;
  }, [preview.showcase]);

  const filteredClips = useMemo(
    () =>
      selectedCategory === 'all'
        ? preview.showcase
        : preview.showcase.filter((clip) => clip.categoryId === selectedCategory),
    [preview.showcase, selectedCategory],
  );

  const featuredClip = useMemo(
    () =>
      preview.showcase.find((clip) => clip.slug === featuredSlug) ??
      preview.showcase.find((clip) => clip.slug === preview.featuredCaseSlug) ??
      preview.showcase[0]!,
    [preview.showcase, preview.featuredCaseSlug, featuredSlug],
  );

  const modalIndex = useMemo(
    () => (modalSlug ? filteredClips.findIndex((clip) => clip.slug === modalSlug) : -1),
    [filteredClips, modalSlug],
  );
  const modalClip =
    modalIndex >= 0
      ? filteredClips[modalIndex]!
      : modalSlug
        ? (preview.showcase.find((clip) => clip.slug === modalSlug) ?? null)
        : null;

  const openModal = useCallback((slug: string) => {
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      openerRef.current = document.activeElement;
    }
    pendingSeekRef.current = null;
    setStagePlaying(false);
    setModalUseDraft(false);
    setModalSlug(slug);
  }, []);

  const closeModal = useCallback(() => {
    pendingSeekRef.current = null;
    const dialog = modalDialogRef.current;
    if (dialog?.open) {
      dialog.close();
    }
    setModalSlug(null);
    setModalUseDraft(false);
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) {
      queueMicrotask(() => opener.focus());
    }
  }, []);

  const stepModal = useCallback(
    (delta: -1 | 1) => {
      if (!filteredClips.length || !modalSlug) return;
      const idx = filteredClips.findIndex((clip) => clip.slug === modalSlug);
      const nextIdx = idx === -1 ? 0 : (idx + delta + filteredClips.length) % filteredClips.length;
      pendingSeekRef.current = null;
      setModalUseDraft(false);
      setModalSlug(filteredClips[nextIdx]!.slug);
    },
    [filteredClips, modalSlug],
  );

  const isModalOpen = Boolean(modalClip);

  useEffect(() => {
    if (!isModalOpen) return;
    const dialog = modalDialogRef.current;
    if (dialog && typeof dialog.showModal === 'function' && !dialog.open) {
      dialog.showModal();
    }
    closeButtonRef.current?.focus();

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isModalOpen]);

  useEffect(() => {
    if (!isModalOpen) return;
    const dialog = modalDialogRef.current;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeModal();
        return;
      }
      if (event.key === 'Tab' && dialog) {
        const focusable = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (focusable.length > 0) {
          const first = focusable[0]!;
          const last = focusable[focusable.length - 1]!;
          const active = document.activeElement as HTMLElement | null;
          if (event.shiftKey && (!active || active === first || !dialog.contains(active))) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && (!active || active === last || !dialog.contains(active))) {
            event.preventDefault();
            first.focus();
          }
        }
        return;
      }
      if (document.activeElement?.tagName === 'VIDEO') return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        stepModal(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        stepModal(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isModalOpen, closeModal, stepModal]);

  const handleToggleVariant = (target: 'stage' | 'modal', slug: string, nextDraft: boolean) => {
    const videoEl = target === 'stage' ? stageVideoRef.current : modalVideoRef.current;
    if (videoEl && videoEl.readyState >= 1) {
      if (Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0) {
        pendingSeekRef.current = { target, slug, time: videoEl.currentTime };
      } else {
        pendingSeekRef.current = null;
      }
    } else if (
      pendingSeekRef.current &&
      (pendingSeekRef.current.target !== target || pendingSeekRef.current.slug !== slug)
    ) {
      pendingSeekRef.current = null;
    }
    if (target === 'stage') {
      setStageUseDraft(nextDraft);
    } else {
      setModalUseDraft(nextDraft);
    }
  };

  const handleVideoPointerDown = useCallback((event: PointerEvent<HTMLVideoElement>) => {
    const video = event.currentTarget;
    videoPausedAtPointerDownRef.current.set(video, video.paused);
  }, []);

  const handleVideoClick = useCallback((event: MouseEvent<HTMLVideoElement>) => {
    const video = event.currentTarget;
    const rect = video.getBoundingClientRect();
    // Ignore clicks in the native bottom controls bar.
    if (rect.height > 0 && event.clientY - rect.top > rect.height - 52) return;
    const pausedBefore = videoPausedAtPointerDownRef.current.get(video);
    videoPausedAtPointerDownRef.current.delete(video);
    if (pausedBefore === undefined) return;
    // Defer one microtask/frame so browsers that natively toggle <video controls> on click
    // flip `video.paused` first and never get double-toggled.
    window.requestAnimationFrame(() => {
      if (!video.isConnected || video.paused !== pausedBefore) return;
      if (video.paused) {
        void video.play().catch(() => {});
      } else {
        video.pause();
      }
    });
  }, []);

  const handleLoadedMetadata = (target: 'stage' | 'modal', slug: string) => {
    const pending = pendingSeekRef.current;
    const videoEl = target === 'stage' ? stageVideoRef.current : modalVideoRef.current;
    if (pending && pending.target === target) {
      if (pending.slug === slug && videoEl) {
        try {
          videoEl.currentTime = Math.min(
            pending.time,
            Math.max(0, (videoEl.duration || pending.time) - 0.1),
          );
        } catch {
          // Ignore seek errors on unbuffered streams.
        }
      }
      pendingSeekRef.current = null;
    }
  };

  const activeStageMedia =
    stageUseDraft && featuredClip.draftVariant
      ? {
          videoUrl: resolvePreviewMediaUrl(featuredClip.draftVariant.videoPath, mediaBaseUrl),
          posterWebpUrl: resolvePreviewMediaUrl(
            featuredClip.draftVariant.posterWebpPath,
            mediaBaseUrl,
          ),
          posterAvifUrl: null,
          resolutionLabel: featuredClip.draftVariant.resolutionLabel,
          dims: `${featuredClip.draftVariant.width}×${featuredClip.draftVariant.height}`,
        }
      : {
          videoUrl: resolvePreviewMediaUrl(featuredClip.videoPath, mediaBaseUrl),
          posterWebpUrl: resolvePreviewMediaUrl(featuredClip.posterWebpPath, mediaBaseUrl),
          posterAvifUrl: featuredClip.posterAvifPath
            ? resolvePreviewMediaUrl(featuredClip.posterAvifPath, mediaBaseUrl)
            : null,
          resolutionLabel: featuredClip.resolutionLabel,
          dims: `${featuredClip.width}×${featuredClip.height}`,
        };

  const activeModalMedia = modalClip
    ? modalUseDraft && modalClip.draftVariant
      ? {
          videoUrl: resolvePreviewMediaUrl(modalClip.draftVariant.videoPath, mediaBaseUrl),
          posterWebpUrl: resolvePreviewMediaUrl(
            modalClip.draftVariant.posterWebpPath,
            mediaBaseUrl,
          ),
          resolutionLabel: modalClip.draftVariant.resolutionLabel,
          dims: `${modalClip.draftVariant.width}×${modalClip.draftVariant.height}`,
        }
      : {
          videoUrl: resolvePreviewMediaUrl(modalClip.videoPath, mediaBaseUrl),
          posterWebpUrl: resolvePreviewMediaUrl(modalClip.posterWebpPath, mediaBaseUrl),
          resolutionLabel: modalClip.resolutionLabel,
          dims: `${modalClip.width}×${modalClip.height}`,
        }
    : null;

  const activeCategoryMeta =
    selectedCategory === 'all' ? null : (categoryById.get(selectedCategory) ?? null);

  return (
    <>
      {/* Featured Cinema Screening Stage */}
      <section className={styles.section} aria-labelledby="featured-screening-heading">
        <div className={styles.sectionHeader}>
          <div>
            <span className="eyebrow">FEATURED SCREENING</span>
            <h2 id="featured-screening-heading">Watch {preview.name} in action</h2>
          </div>
          <p className={styles.sectionSub}>
            Unedited aspect ratios with synchronized native audio and official top-right watermark.
            Click play to stream with sound.
          </p>
        </div>

        <div className={styles.stageFrame} data-testid="preview-featured-stage">
          <div className={styles.stageViewport}>
            {stagePlaying ? (
              <video
                key={`${featuredClip.slug}:${stageUseDraft ? 'draft' : 'full'}`}
                ref={stageVideoRef}
                className={styles.stageVideo}
                src={activeStageMedia.videoUrl}
                poster={activeStageMedia.posterWebpUrl}
                controls
                autoPlay
                playsInline
                preload="metadata"
                data-playing={stageVideoActive ? 'true' : 'false'}
                onPointerDown={handleVideoPointerDown}
                onClick={handleVideoClick}
                onPlay={() => setStageVideoActive(true)}
                onPause={() => setStageVideoActive(false)}
                onEnded={() => setStageVideoActive(false)}
                onLoadedMetadata={() => handleLoadedMetadata('stage', featuredClip.slug)}
              />
            ) : (
              <>
                <picture className={styles.stageVideo}>
                  {activeStageMedia.posterAvifUrl && (
                    <source srcSet={activeStageMedia.posterAvifUrl} type="image/avif" />
                  )}
                  <img
                    className={styles.stageVideo}
                    src={activeStageMedia.posterWebpUrl}
                    alt={`${featuredClip.title} — ${preview.name} preview frame`}
                    fetchPriority="high"
                  />
                </picture>
                <button
                  type="button"
                  className={styles.stagePlayOverlay}
                  onClick={() => setStagePlaying(true)}
                  aria-label={`Play ${featuredClip.title} with audio`}
                >
                  <span className={styles.playDisc} aria-hidden="true">
                    <Icon name="play" size={26} />
                  </span>
                  <span className={styles.playCaption}>
                    Play {formatDuration(featuredClip.durationSec)} ·{' '}
                    {featuredClip.aspectRatioLabel} · Native Audio
                  </span>
                </button>
              </>
            )}
          </div>

          <div className={styles.stageFooter}>
            <div className={styles.stageMetaRow}>
              <div className={styles.stageTitleBlock}>
                <div className={styles.stageTitleKicker}>
                  <span>{categoryById.get(featuredClip.categoryId)?.label ?? 'Showcase'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatOperation(featuredClip.operation)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{featuredClip.shotCountLabel}</span>
                </div>
                <h3 className={styles.stageTitle}>{featuredClip.title}</h3>
                <p className={styles.stageSummary}>{featuredClip.summary}</p>
              </div>

              <div className={styles.stageControlGroup}>
                {featuredClip.draftVariant && (
                  <div
                    className={styles.variantSwitch}
                    role="group"
                    aria-label="Compare 480p draft and 1080p upgraded render"
                  >
                    <button
                      type="button"
                      className={`${styles.variantSwitchBtn} ${
                        !stageUseDraft ? styles.variantSwitchBtnActive : ''
                      }`}
                      onClick={() => handleToggleVariant('stage', featuredClip.slug, false)}
                      aria-pressed={!stageUseDraft}
                    >
                      1080p Upgraded
                    </button>
                    <button
                      type="button"
                      className={`${styles.variantSwitchBtn} ${
                        stageUseDraft ? styles.variantSwitchBtnActive : ''
                      }`}
                      onClick={() => handleToggleVariant('stage', featuredClip.slug, true)}
                      aria-pressed={stageUseDraft}
                    >
                      {featuredClip.draftVariant.label}
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  className={styles.stageActionBtn}
                  onClick={() => setStagePromptOpen((open) => !open)}
                  aria-expanded={stagePromptOpen}
                >
                  <Icon name="code" size={14} />
                  <span>{stagePromptOpen ? 'Hide prompt' : 'Inspect prompt'}</span>
                </button>
                <button
                  type="button"
                  className={styles.stageActionBtn}
                  onClick={() => openModal(featuredClip.slug)}
                >
                  <Icon name="play" size={14} />
                  <span>Cinema view</span>
                </button>
              </div>
            </div>

            <div className={styles.telemetryStrip}>
              <span className={styles.telemetryItem}>
                Duration <strong>{formatDuration(featuredClip.durationSec)}</strong>
              </span>
              <span className={styles.telemetryItem}>
                Source <strong>{activeStageMedia.resolutionLabel}</strong> · Stream{' '}
                <strong>{activeStageMedia.dims}</strong>
              </span>
              <span className={styles.telemetryItem}>
                Ratio <strong>{featuredClip.aspectRatioLabel}</strong> · {featuredClip.fps} fps
              </span>
              <span className={styles.telemetryItem}>
                Audio <strong>{featuredClip.audioNote}</strong>
              </span>
            </div>

            <CreatorAttribution clip={featuredClip} />

            {stagePromptOpen && (
              <PromptAndInputsPanel clip={featuredClip} mediaBaseUrl={mediaBaseUrl} />
            )}
          </div>
        </div>
      </section>

      {/* Filterable Curated Showcase Gallery */}
      <section className={styles.section} id="showcase" aria-labelledby="showcase-gallery-heading">
        <div className={styles.sectionHeader}>
          <div>
            <span className="eyebrow">CURATED SHOWCASE · {preview.showcase.length} CLIPS</span>
            <h2 id="showcase-gallery-heading">Explore capabilities by category</h2>
          </div>
          <p className={styles.sectionSub}>
            Click any clip to open full cinema playback with verbatim prompts, first-frame inputs,
            and creator attribution.
          </p>
        </div>

        <div className={styles.filterBar} role="tablist" aria-label="Filter showcase by category">
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategory === 'all'}
            className={`${styles.filterTab} ${
              selectedCategory === 'all' ? styles.filterTabActive : ''
            }`}
            onClick={() => setSelectedCategory('all')}
          >
            <span>All</span>
            <span className={styles.filterCount}>{preview.showcase.length}</span>
          </button>
          {preview.categories.map((category) => {
            const count = categoryCounts.get(category.id) ?? 0;
            if (!count) return null;
            const active = selectedCategory === category.id;
            return (
              <button
                key={category.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.filterTab} ${active ? styles.filterTabActive : ''}`}
                onClick={() => setSelectedCategory(category.id)}
              >
                <span>{category.label}</span>
                <span className={styles.filterCount}>{count}</span>
              </button>
            );
          })}
        </div>

        {activeCategoryMeta && (
          <p className={styles.categoryNote}>{activeCategoryMeta.description}</p>
        )}

        <div className={styles.showcaseGrid} data-testid="preview-showcase-grid">
          {filteredClips.map((clip) => {
            const posterWebp = resolvePreviewMediaUrl(clip.posterWebpPath, mediaBaseUrl);
            const posterAvif = clip.posterAvifPath
              ? resolvePreviewMediaUrl(clip.posterAvifPath, mediaBaseUrl)
              : null;
            const isStaged = clip.slug === featuredClip.slug;

            return (
              <article
                key={clip.slug}
                className={`${styles.clipCard} ${isStaged ? styles.clipCardFeatured : ''}`}
                data-testid="preview-showcase-card"
                data-case-slug={clip.slug}
              >
                <button
                  type="button"
                  className={styles.clipThumbBtn}
                  onClick={() => openModal(clip.slug)}
                  aria-label={`Play ${clip.title} (${formatDuration(clip.durationSec)})`}
                >
                  <picture className={styles.clipThumbImg}>
                    {posterAvif && <source srcSet={posterAvif} type="image/avif" />}
                    <img
                      className={styles.clipThumbImg}
                      src={posterWebp}
                      alt={`${clip.title} — ${preview.name} watermarked preview`}
                      loading="lazy"
                      decoding="async"
                    />
                  </picture>
                  <span className={styles.clipThumbOverlay} aria-hidden="true">
                    <span className={styles.clipPlayGlyph}>
                      <Icon name="play" size={18} />
                    </span>
                  </span>
                  <span className={styles.clipBottomMeta}>
                    <span className={styles.clipChip}>
                      {formatDuration(clip.durationSec)} · {clip.aspectRatioLabel}
                    </span>
                    {clip.draftVariant ? (
                      <span className={`${styles.clipChip} ${styles.clipChipAccent}`}>
                        480p ↔ 1080p
                      </span>
                    ) : (
                      <span className={styles.clipChip}>{clip.shotCountLabel}</span>
                    )}
                  </span>
                </button>

                <div className={styles.clipBody}>
                  <div className={styles.clipHeaderRow}>
                    <span>{categoryById.get(clip.categoryId)?.label}</span>
                    <span>{formatOperation(clip.operation)}</span>
                  </div>
                  <h3 className={styles.clipTitle}>{clip.title}</h3>
                  <p className={styles.clipSummary}>{clip.summary}</p>
                  <div className={styles.clipMetaFoot}>
                    <span className={styles.creatorCredit}>
                      {clip.creator.external ? (
                        <>
                          By <strong>{clip.creator.name}</strong>
                        </>
                      ) : (
                        clip.creator.name
                      )}
                    </span>
                    <div className={styles.clipActions}>
                      {!isStaged && (
                        <button
                          type="button"
                          className={styles.clipTextBtn}
                          onClick={() => {
                            pendingSeekRef.current = null;
                            setFeaturedSlug(clip.slug);
                            setStageUseDraft(false);
                            setStagePlaying(true);
                            window.scrollTo({ top: 320, behavior: 'smooth' });
                          }}
                        >
                          Stage
                        </button>
                      )}
                      <button
                        type="button"
                        className={styles.clipTextBtn}
                        onClick={() => openModal(clip.slug)}
                      >
                        Inspect
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {preview.watermarkNotice && (
          <p className={styles.watermarkNotice}>
            <strong>Watermark &amp; Attribution Notice:</strong> {preview.watermarkNotice}
          </p>
        )}
      </section>

      {/* Cinema Lightbox Modal */}
      {modalClip && activeModalMedia && (
        <dialog
          ref={modalDialogRef}
          className={styles.modalBackdrop}
          aria-labelledby="preview-modal-title"
          data-testid="preview-cinema-modal"
          onCancel={(event) => {
            event.preventDefault();
            closeModal();
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
        >
          <div className={styles.modalDialog}>
            <div className={styles.modalTopBar}>
              <div className={styles.modalTopTitle}>
                <div className={styles.modalTopKicker}>
                  {categoryById.get(modalClip.categoryId)?.label} ·{' '}
                  {formatOperation(modalClip.operation)} · {modalClip.shotCountLabel}
                </div>
                <h3 id="preview-modal-title">{modalClip.title}</h3>
              </div>

              <div className={styles.modalNavGroup}>
                {filteredClips.length > 1 && (
                  <>
                    <button
                      type="button"
                      className={styles.modalIconBtn}
                      onClick={() => stepModal(-1)}
                      aria-label="Previous clip"
                      title="Previous clip (Left arrow)"
                    >
                      ←
                    </button>
                    <button
                      type="button"
                      className={styles.modalIconBtn}
                      onClick={() => stepModal(1)}
                      aria-label="Next clip"
                      title="Next clip (Right arrow)"
                    >
                      →
                    </button>
                  </>
                )}
                <button
                  ref={closeButtonRef}
                  type="button"
                  className={styles.modalIconBtn}
                  onClick={closeModal}
                  aria-label="Close cinema view"
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            </div>

            <div className={styles.modalScroll}>
              <div className={styles.modalVideoWrap}>
                <video
                  key={`${modalClip.slug}:${modalUseDraft ? 'draft' : 'full'}`}
                  ref={modalVideoRef}
                  className={styles.modalVideo}
                  src={activeModalMedia.videoUrl}
                  poster={activeModalMedia.posterWebpUrl}
                  controls
                  autoPlay
                  playsInline
                  preload="metadata"
                  data-playing={modalVideoActive ? 'true' : 'false'}
                  onPointerDown={handleVideoPointerDown}
                  onClick={handleVideoClick}
                  onPlay={() => setModalVideoActive(true)}
                  onPause={() => setModalVideoActive(false)}
                  onEnded={() => setModalVideoActive(false)}
                  onLoadedMetadata={() => handleLoadedMetadata('modal', modalClip.slug)}
                />
              </div>

              <div className={styles.modalContent}>
                <div className={styles.stageMetaRow}>
                  <p className={styles.stageSummary}>{modalClip.summary}</p>
                  {modalClip.draftVariant && (
                    <div
                      className={styles.variantSwitch}
                      role="group"
                      aria-label="Switch between 480p draft and 1080p upgraded video"
                    >
                      <button
                        type="button"
                        className={`${styles.variantSwitchBtn} ${
                          !modalUseDraft ? styles.variantSwitchBtnActive : ''
                        }`}
                        onClick={() => handleToggleVariant('modal', modalClip.slug, false)}
                        aria-pressed={!modalUseDraft}
                      >
                        1080p Upgraded
                      </button>
                      <button
                        type="button"
                        className={`${styles.variantSwitchBtn} ${
                          modalUseDraft ? styles.variantSwitchBtnActive : ''
                        }`}
                        onClick={() => handleToggleVariant('modal', modalClip.slug, true)}
                        aria-pressed={modalUseDraft}
                      >
                        {modalClip.draftVariant.label}
                      </button>
                    </div>
                  )}
                </div>

                <div className={styles.telemetryStrip}>
                  <span className={styles.telemetryItem}>
                    Duration <strong>{formatDuration(modalClip.durationSec)}</strong>
                  </span>
                  <span className={styles.telemetryItem}>
                    Source <strong>{activeModalMedia.resolutionLabel}</strong> · Stream{' '}
                    <strong>{activeModalMedia.dims}</strong>
                  </span>
                  <span className={styles.telemetryItem}>
                    Ratio <strong>{modalClip.aspectRatioLabel}</strong> · {modalClip.fps} fps
                  </span>
                  <span className={styles.telemetryItem}>
                    Audio <strong>{modalClip.audioNote}</strong>
                  </span>
                </div>

                <CreatorAttribution clip={modalClip} />
                <PromptAndInputsPanel clip={modalClip} mediaBaseUrl={mediaBaseUrl} />
              </div>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}
