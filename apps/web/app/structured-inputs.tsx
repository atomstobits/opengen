'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type {
  AssetRef,
  GenerationElement,
  GenerationShot,
  Keyframe,
} from '@media-router/contracts';
import { AudioRecorderControl } from './audio-recorder-control';
import { useEarlyTyping } from './early-typing';
import { promptContainsReferenceToken } from './playground-fields';
import {
  ReferenceUpload,
  type ReferenceMediaKind,
  type UploadedReference,
} from './reference-upload';
import type { WorkspaceAssetMediaPrefix, WorkspaceAssetSelection } from './workspace-asset-picker';
import styles from './playground-controls.module.css';

export type AssetPreviewMap = Record<string, { previewUrl: string; mediaType: string }>;

const MEDIA_PREFIX_BY_KIND: Record<ReferenceMediaKind, WorkspaceAssetMediaPrefix> = {
  image: 'image/',
  video: 'video/',
  audio: 'audio/',
  document: 'application/pdf',
  mesh: 'model/gltf-binary',
};

function previewUrlForAsset(
  value: AssetRef | undefined,
  assetPreviews?: AssetPreviewMap,
): string | undefined {
  if (!value) return undefined;
  if (value.assetKey) return assetPreviews?.[value.assetKey]?.previewUrl;
  if (value.url) {
    if (
      value.url.startsWith('https://') ||
      value.url.startsWith('blob:') ||
      value.url.startsWith('/media/') ||
      value.url.startsWith('/playground-examples/')
    ) {
      return value.url;
    }
  }
  return undefined;
}

export function assetDisplayIdentity(
  value: AssetRef | undefined,
  filenames?: Record<string, string>,
): string | undefined {
  if (!value) return undefined;
  if (value.assetKey) {
    return filenames?.[value.assetKey] ?? value.assetKey.split('/').at(-1) ?? value.assetKey;
  }
  if (value.url) {
    try {
      const source = new URL(value.url);
      if (source.protocol === 'https:') {
        return decodeURIComponent(
          source.pathname.split('/').filter(Boolean).at(-1) ?? source.hostname,
        );
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function mediaBadgeLabel(media: ReferenceMediaKind): string {
  if (media === 'document') return 'PDF';
  if (media === 'mesh') return '3D';
  if (media === 'video') return 'VID';
  if (media === 'audio') return 'AUD';
  return 'IMG';
}

const EMPTY_ELEMENTS: GenerationElement[] = [];
const EMPTY_KEYFRAMES: Keyframe[] = [];

export function useStableRowKeys<T>(items: readonly T[], prefix: string) {
  const nextIdRef = useRef(0);
  const keysRef = useRef<string[]>([]);
  const prevItemsRef = useRef<readonly T[]>(items);
  const localMutationRef = useRef(false);

  const allocateKey = () => `${prefix}-${++nextIdRef.current}`;

  if (items !== prevItemsRef.current) {
    prevItemsRef.current = items;
    if (localMutationRef.current) {
      localMutationRef.current = false;
    } else {
      keysRef.current = items.map(() => allocateKey());
    }
  }
  while (keysRef.current.length < items.length) {
    keysRef.current.push(allocateKey());
  }
  if (keysRef.current.length > items.length) {
    keysRef.current.length = items.length;
  }

  return {
    keys: keysRef.current,
    markLocalEdit: () => {
      localMutationRef.current = true;
    },
    markAdd: (count = 1) => {
      localMutationRef.current = true;
      for (let i = 0; i < count; i += 1) {
        keysRef.current.push(allocateKey());
      }
    },
    markRemove: (index: number) => {
      localMutationRef.current = true;
      keysRef.current.splice(index, 1);
    },
    markSwap: (from: number, to: number) => {
      localMutationRef.current = true;
      const next = [...keysRef.current];
      const temp = next[from];
      next[from] = next[to]!;
      next[to] = temp!;
      keysRef.current = next;
    },
    markClear: () => {
      localMutationRef.current = true;
      keysRef.current = [];
    },
  };
}

export function MediaAssetSlot({
  label,
  slotKey,
  value,
  media,
  authenticated,
  disabled = false,
  filenames,
  assetPreviews,
  onRememberFile,
  onOpenWorkspacePicker,
  onOpenMaskBrush,
  showHint = true,
  onChange,
}: {
  label: string;
  slotKey?: string;
  value?: AssetRef;
  media: ReferenceMediaKind;
  authenticated: boolean;
  disabled?: boolean;
  filenames?: Record<string, string>;
  assetPreviews?: AssetPreviewMap;
  onRememberFile: (file: UploadedReference) => void;
  onOpenWorkspacePicker?: (
    mediaPrefix: WorkspaceAssetMediaPrefix,
    onSelect: (asset: WorkspaceAssetSelection) => void,
  ) => void;
  onOpenMaskBrush?: () => void;
  showHint?: boolean;
  onChange: (value: AssetRef | undefined) => void;
}) {
  const mode = value && 'assetKey' in value ? 'owned' : 'url';
  const hasValue = Boolean(value?.url || value?.assetKey);
  const id = useId();
  const assetRow = useRef<HTMLDivElement>(null);
  useEarlyTyping(assetRow, () => {
    // Both fields hold their early text again by now.
    const source = assetRow.current!.querySelector('select')!.value;
    const address = assetRow.current!.querySelector('input')!.value;
    onChange(source === 'owned' ? { assetKey: address } : { url: address });
  });
  const identity = assetDisplayIdentity(value, filenames);
  const previewSrc = previewUrlForAsset(value, assetPreviews);
  const resolvedMediaType = value?.assetKey
    ? assetPreviews?.[value.assetKey]?.mediaType
    : undefined;
  const previewKind: ReferenceMediaKind = resolvedMediaType?.startsWith('video/')
    ? 'video'
    : resolvedMediaType?.startsWith('audio/')
      ? 'audio'
      : resolvedMediaType === 'application/pdf'
        ? 'document'
        : resolvedMediaType === 'model/gltf-binary'
          ? 'mesh'
          : media;

  return (
    <div className={styles.assetBox}>
      {hasValue && (
        <div className={`${styles.mediaPreviewCard} og-private-content ph-no-capture`}>
          {previewSrc && previewKind === 'image' ? (
            <img className={styles.mediaPreviewThumb} src={previewSrc} alt={identity ?? label} />
          ) : previewSrc && previewKind === 'video' ? (
            <video
              className={styles.mediaPreviewVideo}
              src={previewSrc}
              controls
              muted
              playsInline
              preload="metadata"
            />
          ) : previewSrc && previewKind === 'audio' ? (
            <audio
              className={styles.mediaPreviewAudio}
              src={previewSrc}
              controls
              preload="metadata"
            />
          ) : (
            <span className={styles.mediaPreviewBadge} aria-hidden="true">
              {mediaBadgeLabel(previewKind)}
            </span>
          )}
          <div className={styles.mediaPreviewMeta}>
            <strong>{identity ?? (mode === 'owned' ? value?.assetKey : value?.url)}</strong>
            <span className={styles.meta}>
              {mode === 'owned' ? 'Private workspace input' : 'External HTTPS URL'}
            </span>
          </div>
        </div>
      )}

      <div className={styles.assetActionsRow}>
        <ReferenceUpload
          media={media}
          label={label}
          contextKey={`${slotKey ?? label}:${JSON.stringify(value)}`}
          authenticated={authenticated}
          disabled={disabled}
          onAttach={(file) => {
            onRememberFile(file);
            onChange({ assetKey: file.key });
          }}
        />
        {onOpenWorkspacePicker && (
          <button
            type="button"
            className={styles.subtleAction}
            disabled={!authenticated || disabled}
            title={
              authenticated
                ? 'Choose a file already stored in your workspace'
                : 'Sign in with generate access to browse workspace assets'
            }
            onClick={() =>
              onOpenWorkspacePicker(MEDIA_PREFIX_BY_KIND[media], (selected) => {
                onRememberFile({
                  key: selected.assetKey,
                  filename: selected.assetKey.split('/').at(-1) ?? selected.assetKey,
                  mediaType: selected.mediaType,
                  ...(selected.previewUrl ? { previewUrl: selected.previewUrl } : {}),
                });
                onChange({ assetKey: selected.assetKey });
              })
            }
          >
            Workspace assets
          </button>
        )}
        {onOpenMaskBrush && (
          <button
            type="button"
            className={styles.subtleAction}
            disabled={!authenticated || disabled}
            title={
              authenticated
                ? 'Paint an edit mask over the first reference image'
                : 'Sign in with generate access to paint a mask'
            }
            onClick={onOpenMaskBrush}
          >
            Create mask
          </button>
        )}
        {media === 'audio' && (
          <AudioRecorderControl
            disabled={!authenticated || disabled}
            onUploaded={(uploaded) => {
              onRememberFile(uploaded);
              onChange({ assetKey: uploaded.key });
            }}
          />
        )}
      </div>

      <div ref={assetRow} className={styles.assetRow}>
        <select
          data-early-typing
          autoComplete="off"
          className={styles.assetMode}
          aria-label={`${label} source`}
          value={mode}
          disabled={disabled}
          onChange={(event) =>
            onChange(event.target.value === 'owned' ? { assetKey: '' } : { url: '' })
          }
        >
          <option value="url">URL</option>
          <option value="owned">Input key</option>
        </select>
        <input
          id={id}
          data-early-typing
          className={styles.assetInput}
          aria-label={`${label} ${mode === 'owned' ? 'owned input key' : 'URL'}`}
          type={mode === 'url' ? 'url' : 'text'}
          autoComplete="off"
          disabled={disabled}
          value={value?.assetKey ?? value?.url ?? ''}
          placeholder={mode === 'owned' ? 'Workspace input key' : 'https://…'}
          onChange={(event) =>
            onChange(
              event.target.value
                ? mode === 'owned'
                  ? { assetKey: event.target.value }
                  : { url: event.target.value }
                : undefined,
            )
          }
        />
        {hasValue && (
          <button
            type="button"
            className={styles.clearBtn}
            aria-label={`Clear ${label.toLowerCase()}`}
            disabled={disabled}
            onClick={() => onChange(undefined)}
          >
            Clear
          </button>
        )}
      </div>

      {!identity && showHint && (
        <p className={styles.hint}>
          {authenticated
            ? 'Drop or upload a private file, pick from Workspace assets, or paste an HTTPS URL.'
            : 'Paste an HTTPS URL, or sign in to upload a private file.'}
        </p>
      )}
    </div>
  );
}

const SIZE_PRESETS: ReadonlyArray<{ label: string; width: number; height: number }> = [
  { label: '1024×1024', width: 1024, height: 1024 },
  { label: '1280×720', width: 1280, height: 720 },
  { label: '720×1280', width: 720, height: 1280 },
  { label: '1920×1080', width: 1920, height: 1080 },
  { label: '1080×1920', width: 1080, height: 1920 },
];

export function SizeInput({
  value,
  modelId,
  disabled = false,
  description,
  compatBadge,
  onChange,
  onPendingChange,
}: {
  value?: { width: number; height: number };
  modelId: string;
  disabled?: boolean;
  description?: string;
  compatBadge?: ReactNode;
  onChange: (next: { width: number; height: number } | undefined) => void;
  onPendingChange?: (pending: boolean) => void;
}) {
  const step = modelId.startsWith('openai/gpt-image-') ? 16 : 8;
  const [lockedRatio, setLockedRatio] = useState<number | null>(null);
  const locked = lockedRatio !== null;
  const [infoOpen, setInfoOpen] = useState(false);
  const [widthText, setWidthText] = useState(value?.width ? String(value.width) : '');
  const [heightText, setHeightText] = useState(value?.height ? String(value.height) : '');

  const [shown, setShown] = useState(value);
  if (value?.width !== shown?.width || value?.height !== shown?.height) {
    setShown(value);
    setWidthText(value?.width ? String(value.width) : '');
    setHeightText(value?.height ? String(value.height) : '');
  }

  const sizeRow = useRef<HTMLDivElement>(null);
  useEarlyTyping(sizeRow, () => {
    // Both fields hold their early text again by now.
    const [width = '', height = ''] = Array.from(
      sizeRow.current!.querySelectorAll('input'),
      (field) => field.value,
    );
    setWidthText(width);
    setHeightText(height);
    if (Number(width) > 0 && Number(height) > 0)
      onChange({ width: Math.round(Number(width)), height: Math.round(Number(height)) });
  });

  const widthId = useId();
  const heightId = useId();

  const widthTrim = widthText.trim();
  const heightTrim = heightText.trim();
  const bothEmpty = !widthTrim && !heightTrim;
  const parsedW = Number(widthTrim);
  const parsedH = Number(heightTrim);
  const hasValidDims =
    Boolean(widthTrim) &&
    Boolean(heightTrim) &&
    Number.isFinite(parsedW) &&
    parsedW > 0 &&
    Number.isFinite(parsedH) &&
    parsedH > 0;
  const matchesValue = bothEmpty
    ? value === undefined
    : hasValidDims && value?.width === Math.round(parsedW) && value?.height === Math.round(parsedH);
  const hasPendingEdit = !matchesValue;

  useEffect(() => {
    onPendingChange?.(hasPendingEdit);
  }, [hasPendingEdit, onPendingChange]);

  useEffect(() => {
    return () => {
      onPendingChange?.(false);
    };
  }, [onPendingChange]);

  function snapDim(dim: number): number {
    const clamped = Math.max(64, Math.min(16384, Math.round(dim)));
    if (step === 16) return Math.max(64, Math.round(clamped / 16) * 16);
    return clamped;
  }

  function handleWidthChange(raw: string) {
    setWidthText(raw);
    if (!raw.trim()) {
      if (!heightText.trim()) onChange(undefined);
      return;
    }
    const nextW = Number(raw);
    if (!Number.isFinite(nextW) || nextW <= 0) return;
    if (lockedRatio !== null && lockedRatio > 0) {
      const scaledH = snapDim(nextW / lockedRatio);
      setHeightText(String(scaledH));
      onChange({ width: Math.round(nextW), height: scaledH });
      return;
    }
    if (Number.isFinite(parsedH) && parsedH > 0) {
      onChange({ width: Math.round(nextW), height: Math.round(parsedH) });
    }
  }

  function handleHeightChange(raw: string) {
    setHeightText(raw);
    if (!raw.trim()) {
      if (!widthText.trim()) onChange(undefined);
      return;
    }
    const nextH = Number(raw);
    if (!Number.isFinite(nextH) || nextH <= 0) return;
    if (lockedRatio !== null && lockedRatio > 0) {
      const scaledW = snapDim(nextH * lockedRatio);
      setWidthText(String(scaledW));
      onChange({ width: scaledW, height: Math.round(nextH) });
      return;
    }
    if (Number.isFinite(parsedW) && parsedW > 0) {
      onChange({ width: Math.round(parsedW), height: Math.round(nextH) });
    }
  }

  return (
    <div className={`${styles.wide} ${styles.structuredCard}`}>
      <div className={styles.structuredHeader}>
        <div className={styles.label}>
          <span className={styles.labelTitleGroup}>
            <span>Exact output size</span>
            {description && (
              <button
                type="button"
                className={styles.infoBtn}
                data-early-click
                aria-label="About Exact output size"
                title={description}
                aria-expanded={infoOpen}
                onClick={() => setInfoOpen((open) => !open)}
              >
                i
              </button>
            )}
            {compatBadge}
          </span>
          {hasValidDims ? (
            <span className={styles.metricPill}>
              {Math.round(parsedW)} × {Math.round(parsedH)} px ·{' '}
              {((Math.round(parsedW) * Math.round(parsedH)) / 1_000_000).toFixed(2)} MP
            </span>
          ) : (
            <span className={styles.meta}>Unset (uses resolution &amp; aspect ratio)</span>
          )}
        </div>
      </div>
      {infoOpen && description && (
        <p className={styles.tooltipPopover} role="note">
          {description}
        </p>
      )}

      <div className={styles.sizeRow} ref={sizeRow}>
        <label className={styles.sizeField} htmlFor={widthId}>
          <span className={styles.meta}>Width (px)</span>
          <input
            id={widthId}
            type="number"
            data-early-typing
            autoComplete="off"
            aria-label="Width (px)"
            min={64}
            max={16384}
            step={step}
            disabled={disabled}
            placeholder="e.g. 1024"
            value={widthText}
            onChange={(event) => handleWidthChange(event.target.value)}
          />
        </label>

        <button
          type="button"
          className={styles.subtleAction}
          aria-label="Swap width and height"
          disabled={disabled || !hasValidDims}
          onClick={() => {
            if (!hasValidDims) return;
            const nextW = Math.round(parsedH);
            const nextH = Math.round(parsedW);
            setWidthText(String(nextW));
            setHeightText(String(nextH));
            if (lockedRatio !== null && lockedRatio > 0) {
              setLockedRatio(1 / lockedRatio);
            }
            onChange({ width: nextW, height: nextH });
          }}
        >
          ⇄
        </button>

        <label className={styles.sizeField} htmlFor={heightId}>
          <span className={styles.meta}>Height (px)</span>
          <input
            id={heightId}
            type="number"
            data-early-typing
            autoComplete="off"
            aria-label="Height (px)"
            min={64}
            max={16384}
            step={step}
            disabled={disabled}
            placeholder="e.g. 1024"
            value={heightText}
            onChange={(event) => handleHeightChange(event.target.value)}
          />
        </label>

        <button
          type="button"
          className={styles.chipBtn}
          aria-pressed={locked}
          disabled={disabled}
          onClick={() => {
            if (lockedRatio !== null) {
              setLockedRatio(null);
            } else {
              const captured = hasValidDims
                ? parsedW / parsedH
                : value && value.width > 0 && value.height > 0
                  ? value.width / value.height
                  : 1;
              setLockedRatio(captured);
            }
          }}
        >
          {locked ? 'Ratio locked' : 'Lock ratio'}
        </button>

        {hasPendingEdit && (
          <button
            type="button"
            className={styles.clearBtn}
            disabled={disabled}
            onClick={() => {
              setWidthText(value?.width ? String(value.width) : '');
              setHeightText(value?.height ? String(value.height) : '');
            }}
          >
            Discard edit
          </button>
        )}

        {value !== undefined && (
          <button
            type="button"
            className={styles.clearBtn}
            disabled={disabled}
            onClick={() => {
              setWidthText('');
              setHeightText('');
              setLockedRatio(null);
              onChange(undefined);
            }}
          >
            Clear
          </button>
        )}
      </div>

      <div className={styles.chipRow} role="group" aria-label="Size presets" data-early-click>
        {SIZE_PRESETS.map((preset) => {
          const active = value?.width === preset.width && value?.height === preset.height;
          return (
            <button
              key={preset.label}
              type="button"
              className={styles.chipBtn}
              aria-pressed={active}
              disabled={disabled}
              onClick={() => {
                setWidthText(String(preset.width));
                setHeightText(String(preset.height));
                if (lockedRatio !== null) {
                  setLockedRatio(preset.width / preset.height);
                }
                onChange({ width: preset.width, height: preset.height });
              }}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {hasPendingEdit ? (
        <p className={styles.error} role="alert">
          Enter both width and height (positive pixels) or discard this edit before generating.
        </p>
      ) : (
        <p className={styles.hint}>
          Setting exact pixel dimensions automatically clears resolution and aspect ratio.
        </p>
      )}
    </div>
  );
}

function ShotDurationInput({
  index,
  duration,
  disabled,
  onCommit,
}: {
  index: number;
  duration: number;
  disabled: boolean;
  onCommit: (nextDuration: number) => void;
}) {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 5;
  const [text, setText] = useState(String(safeDuration));

  useEffect(() => {
    setText(String(safeDuration));
  }, [safeDuration]);

  return (
    <label className={styles.shotDurationField}>
      <span className={styles.meta}>Duration (s)</span>
      <input
        type="number"
        aria-label={`Shot ${index + 1} duration (seconds)`}
        min={1}
        max={300}
        step="any"
        required
        disabled={disabled}
        value={text}
        onChange={(event) => {
          const raw = event.target.value;
          setText(raw);
          if (!raw.trim()) return;
          const parsed = Number(raw);
          if (Number.isFinite(parsed) && parsed > 0) {
            onCommit(Math.min(300, parsed));
          }
        }}
        onBlur={() => {
          const parsed = Number(text);
          if (!text.trim() || !Number.isFinite(parsed) || parsed <= 0) {
            setText(String(safeDuration));
            if (!Number.isFinite(duration) || duration <= 0) {
              onCommit(safeDuration);
            }
          }
        }}
      />
    </label>
  );
}

export function ShotsEditor({
  value = [],
  maxShots = 20,
  targetDuration,
  disabled = false,
  description,
  compatBadge,
  onChange,
}: {
  value?: GenerationShot[];
  maxShots?: number;
  targetDuration?: number | 'auto';
  disabled?: boolean;
  description?: string;
  compatBadge?: ReactNode;
  onChange: (next: GenerationShot[] | undefined) => void;
}) {
  const [infoOpen, setInfoOpen] = useState(false);
  const totalDuration = value.reduce(
    (sum, shot) => sum + (Number.isFinite(shot.duration) && shot.duration > 0 ? shot.duration : 0),
    0,
  );
  const roundedSum = Math.round(totalDuration * 100) / 100;

  function commit(next: GenerationShot[]) {
    onChange(next.length > 0 ? next : undefined);
  }

  function move(index: number, delta: number) {
    const next = [...value];
    [next[index], next[index + delta]] = [next[index + delta]!, next[index]!];
    commit(next);
  }

  return (
    <div className={`${styles.wide} ${styles.structuredCard}`}>
      <div className={styles.structuredHeader}>
        <div className={styles.label}>
          <span className={styles.labelTitleGroup}>
            <span>Shots</span>
            {description && (
              <button
                type="button"
                className={styles.infoBtn}
                data-early-click
                aria-label="About Shots"
                title={description}
                aria-expanded={infoOpen}
                onClick={() => setInfoOpen((open) => !open)}
              >
                i
              </button>
            )}
            {compatBadge}
          </span>
          <span className={styles.labelMeta}>
            <span className={styles.metricPill}>
              {value.length} / {maxShots}
            </span>
            <span className={styles.metricPill}>
              Sum: {roundedSum}s{typeof targetDuration === 'number' ? ` / ${targetDuration}s` : ''}
            </span>
          </span>
        </div>
      </div>
      {infoOpen && description && (
        <p className={styles.tooltipPopover} role="note">
          {description}
        </p>
      )}

      {value.length === 0 ? (
        <p className={styles.hint}>
          Break the video into ordered multi-shot prompts with per-shot durations in seconds.
        </p>
      ) : (
        <div className={styles.cardList}>
          {value.map((shot, index) => (
            <div className={styles.subCard} key={index}>
              <div className={styles.subCardHead}>
                <span className={styles.refIndex}>Shot {index + 1}</span>
                <div className={styles.refItemActions}>
                  {value.length > 1 && (
                    <>
                      <button
                        type="button"
                        aria-label={`Move shot ${index + 1} up`}
                        disabled={disabled || index === 0}
                        onClick={() => move(index, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label={`Move shot ${index + 1} down`}
                        disabled={disabled || index === value.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        ↓
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    aria-label={`Duplicate shot ${index + 1}`}
                    disabled={disabled || value.length >= maxShots}
                    onClick={() => {
                      const next = [...value];
                      next.splice(index + 1, 0, {
                        prompt: shot.prompt,
                        duration: shot.duration > 0 ? shot.duration : 5,
                      });
                      commit(next);
                    }}
                  >
                    Duplicate
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove shot ${index + 1}`}
                    disabled={disabled}
                    onClick={() => commit(value.filter((_, pos) => pos !== index))}
                  >
                    ×
                  </button>
                </div>
              </div>

              <div className={styles.shotFields}>
                <label className={styles.field}>
                  <span className={styles.meta}>Shot {index + 1} prompt</span>
                  <textarea
                    className="og-private-content"
                    data-og-private="true"
                    rows={2}
                    aria-label={`Shot ${index + 1} prompt`}
                    disabled={disabled}
                    placeholder="Describe camera motion and action for this shot…"
                    value={shot.prompt}
                    onChange={(event) => {
                      const next = value.map((item, pos) =>
                        pos === index ? { ...item, prompt: event.target.value } : item,
                      );
                      commit(next);
                    }}
                  />
                </label>

                <ShotDurationInput
                  index={index}
                  duration={shot.duration}
                  disabled={disabled}
                  onCommit={(nextDuration) => {
                    const next = value.map((item, pos) =>
                      pos === index ? { ...item, duration: nextDuration } : item,
                    );
                    commit(next);
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className={styles.actions}>
        <button
          type="button"
          className={styles.subtleAction}
          disabled={disabled || value.length >= maxShots}
          onClick={() => commit([...value, { prompt: '', duration: 5 }])}
        >
          + Add shot
        </button>
        {value.length > 0 && (
          <button
            type="button"
            className={styles.clearBtn}
            disabled={disabled}
            onClick={() => onChange(undefined)}
          >
            Clear shots
          </button>
        )}
      </div>
    </div>
  );
}

function ElementImagesEditor({
  elementIndex,
  elementKey,
  images,
  authenticated,
  disabled,
  filenames,
  assetPreviews,
  onRememberFile,
  onOpenWorkspacePicker,
  onChange,
}: {
  elementIndex: number;
  elementKey: string;
  images: AssetRef[];
  authenticated: boolean;
  disabled: boolean;
  filenames?: Record<string, string>;
  assetPreviews?: AssetPreviewMap;
  onRememberFile: (file: UploadedReference) => void;
  onOpenWorkspacePicker?: (
    mediaPrefix: WorkspaceAssetMediaPrefix,
    onSelect: (asset: WorkspaceAssetSelection) => void,
  ) => void;
  onChange: (nextImages: AssetRef[]) => void;
}) {
  const imageKeys = useStableRowKeys(images, `${elementKey}-img`);

  return (
    <div className={styles.elementImagesStack}>
      {images.map((img, imgIdx) => {
        const imgKey = imageKeys.keys[imgIdx]!;
        return (
          <div className={styles.elementImageItem} key={imgKey}>
            <div className={styles.subCardHead}>
              <span className={styles.meta}>Image {imgIdx + 1}</span>
              {images.length > 1 && (
                <button
                  type="button"
                  className={styles.clearBtn}
                  aria-label={`Remove element ${elementIndex + 1} image ${imgIdx + 1}`}
                  disabled={disabled}
                  onClick={() => {
                    imageKeys.markRemove(imgIdx);
                    onChange(images.filter((_, p) => p !== imgIdx));
                  }}
                >
                  Remove image
                </button>
              )}
            </div>
            <MediaAssetSlot
              label={`Element ${elementIndex + 1} image ${imgIdx + 1}`}
              slotKey={imgKey}
              media="image"
              value={img}
              authenticated={authenticated}
              disabled={disabled}
              filenames={filenames}
              assetPreviews={assetPreviews}
              onRememberFile={onRememberFile}
              onOpenWorkspacePicker={onOpenWorkspacePicker}
              showHint={false}
              onChange={(nextAsset) => {
                imageKeys.markLocalEdit();
                onChange(
                  images.map((item, p) => (p === imgIdx ? (nextAsset ?? { url: '' }) : item)),
                );
              }}
            />
          </div>
        );
      })}
      {images.length < 10 && (
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.subtleAction}
            disabled={disabled}
            onClick={() => {
              imageKeys.markAdd(1);
              onChange([...images, { url: '' }]);
            }}
          >
            + Add element image
          </button>
        </div>
      )}
    </div>
  );
}

export function ElementsEditor({
  value = EMPTY_ELEMENTS,
  maxElements = 15,
  authenticated,
  prompt,
  filenames,
  assetPreviews,
  onRememberFile,
  onInsertPromptTag,
  onOpenWorkspacePicker,
  disabled = false,
  description,
  compatBadge,
  onChange,
}: {
  value?: GenerationElement[];
  maxElements?: number;
  authenticated: boolean;
  prompt?: string;
  filenames?: Record<string, string>;
  assetPreviews?: AssetPreviewMap;
  onRememberFile: (file: UploadedReference) => void;
  onInsertPromptTag?: (token: string) => void;
  onOpenWorkspacePicker?: (
    mediaPrefix: WorkspaceAssetMediaPrefix,
    onSelect: (asset: WorkspaceAssetSelection) => void,
  ) => void;
  disabled?: boolean;
  description?: string;
  compatBadge?: ReactNode;
  onChange: (next: GenerationElement[] | undefined) => void;
}) {
  const [infoOpen, setInfoOpen] = useState(false);
  const rowKeys = useStableRowKeys(value, 'element');

  function commit(next: GenerationElement[]) {
    onChange(next.length > 0 ? next : undefined);
  }

  function nextElementId(): string {
    const used = new Set(value.map((el) => el.id.trim()));
    let n = value.length + 1;
    while (used.has(`Element${n}`)) n += 1;
    return `Element${n}`;
  }

  function updateElement(index: number, nextEl: GenerationElement) {
    rowKeys.markLocalEdit();
    commit(value.map((el, pos) => (pos === index ? nextEl : el)));
  }

  return (
    <div className={`${styles.wide} ${styles.structuredCard}`}>
      <div className={styles.structuredHeader}>
        <div className={styles.label}>
          <span className={styles.labelTitleGroup}>
            <span>Elements</span>
            {description && (
              <button
                type="button"
                className={styles.infoBtn}
                data-early-click
                aria-label="About Elements"
                title={description}
                aria-expanded={infoOpen}
                onClick={() => setInfoOpen((open) => !open)}
              >
                i
              </button>
            )}
            {compatBadge}
          </span>
          <span className={styles.metricPill}>
            {value.length} / {maxElements}
          </span>
        </div>
      </div>
      {infoOpen && description && (
        <p className={styles.tooltipPopover} role="note">
          {description}
        </p>
      )}

      {value.length === 0 ? (
        <p className={styles.hint}>
          Define named subjects or characters with images or a reference video, then insert their{' '}
          <code>@Element</code> tag into Prompt.
        </p>
      ) : (
        <div className={styles.cardList}>
          {value.map((element, index) => {
            const rowKey = rowKeys.keys[index]!;
            const isVideoMode = 'video' in element && element.video !== undefined;
            const trimmedId = element.id.trim();
            const token = trimmedId ? `@${trimmedId}` : null;
            const referenced = token ? promptContainsReferenceToken(prompt, token) : false;

            return (
              <div className={styles.subCard} key={rowKey}>
                <div className={styles.subCardHead}>
                  <span className={styles.refIndex}>Element {index + 1}</span>
                  {token && onInsertPromptTag && (
                    <button
                      type="button"
                      className={styles.refTokenBtn}
                      aria-pressed={referenced}
                      aria-label={`Insert ${token} in prompt`}
                      disabled={disabled}
                      onClick={() => onInsertPromptTag(token)}
                    >
                      {token}
                    </button>
                  )}
                  <div className={styles.refItemActions}>
                    <button
                      type="button"
                      aria-label={`Remove element ${index + 1}`}
                      disabled={disabled}
                      onClick={() => {
                        rowKeys.markRemove(index);
                        commit(value.filter((_, pos) => pos !== index));
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>

                <div className={styles.grid}>
                  <label className={styles.field}>
                    <span className={styles.meta}>Element ID</span>
                    <input
                      type="text"
                      aria-label={`Element ${index + 1} ID`}
                      maxLength={100}
                      disabled={disabled}
                      placeholder={`Element${index + 1}`}
                      value={element.id}
                      onChange={(event) =>
                        updateElement(index, { ...element, id: event.target.value })
                      }
                    />
                  </label>

                  <label className={styles.field}>
                    <span className={styles.meta}>Description (optional)</span>
                    <input
                      type="text"
                      aria-label={`Element ${index + 1} description`}
                      maxLength={2000}
                      disabled={disabled}
                      placeholder="Short visual notes…"
                      value={element.description ?? ''}
                      onChange={(event) => {
                        const description = event.target.value || undefined;
                        if (isVideoMode) {
                          updateElement(index, {
                            id: element.id,
                            ...(description ? { description } : {}),
                            video: element.video,
                            ...(element.voice ? { voice: element.voice } : {}),
                          });
                        } else {
                          updateElement(index, {
                            id: element.id,
                            ...(description ? { description } : {}),
                            images: element.images,
                            ...(element.voice ? { voice: element.voice } : {}),
                          });
                        }
                      }}
                    />
                  </label>
                </div>

                <div
                  className={styles.elementModeRow}
                  role="group"
                  aria-label={`Element ${index + 1} media mode`}
                >
                  <span className={styles.meta}>Visual source:</span>
                  <button
                    type="button"
                    className={styles.chipBtn}
                    aria-pressed={!isVideoMode}
                    disabled={disabled}
                    onClick={() => {
                      if (!isVideoMode) return;
                      updateElement(index, {
                        id: element.id,
                        ...(element.description ? { description: element.description } : {}),
                        images: [{ url: '' }],
                        ...(element.voice ? { voice: element.voice } : {}),
                      });
                    }}
                  >
                    Images
                  </button>
                  <button
                    type="button"
                    className={styles.chipBtn}
                    aria-pressed={isVideoMode}
                    disabled={disabled}
                    onClick={() => {
                      if (isVideoMode) return;
                      updateElement(index, {
                        id: element.id,
                        ...(element.description ? { description: element.description } : {}),
                        video: { url: '' },
                        ...(element.voice ? { voice: element.voice } : {}),
                      });
                    }}
                  >
                    Video
                  </button>
                </div>

                {isVideoMode ? (
                  <MediaAssetSlot
                    label={`Element ${index + 1} video`}
                    slotKey={`${rowKey}-video`}
                    media="video"
                    value={element.video}
                    authenticated={authenticated}
                    disabled={disabled}
                    filenames={filenames}
                    assetPreviews={assetPreviews}
                    onRememberFile={onRememberFile}
                    onOpenWorkspacePicker={onOpenWorkspacePicker}
                    showHint={false}
                    onChange={(nextAsset) =>
                      updateElement(index, {
                        id: element.id,
                        ...(element.description ? { description: element.description } : {}),
                        video: nextAsset ?? { url: '' },
                        ...(element.voice ? { voice: element.voice } : {}),
                      })
                    }
                  />
                ) : (
                  <ElementImagesEditor
                    elementIndex={index}
                    elementKey={rowKey}
                    images={element.images}
                    authenticated={authenticated}
                    disabled={disabled}
                    filenames={filenames}
                    assetPreviews={assetPreviews}
                    onRememberFile={onRememberFile}
                    onOpenWorkspacePicker={onOpenWorkspacePicker}
                    onChange={(nextImages) =>
                      updateElement(index, { ...element, images: nextImages })
                    }
                  />
                )}

                <div className={styles.elementVoiceWrap}>
                  <span className={styles.meta}>Voice reference (optional)</span>
                  <MediaAssetSlot
                    label={`Element ${index + 1} voice`}
                    slotKey={`${rowKey}-voice`}
                    media="audio"
                    value={element.voice}
                    authenticated={authenticated}
                    disabled={disabled}
                    filenames={filenames}
                    assetPreviews={assetPreviews}
                    onRememberFile={onRememberFile}
                    onOpenWorkspacePicker={onOpenWorkspacePicker}
                    showHint={false}
                    onChange={(nextVoice) => {
                      if (isVideoMode) {
                        updateElement(index, {
                          id: element.id,
                          ...(element.description ? { description: element.description } : {}),
                          video: element.video,
                          ...(nextVoice ? { voice: nextVoice } : {}),
                        });
                      } else {
                        updateElement(index, {
                          id: element.id,
                          ...(element.description ? { description: element.description } : {}),
                          images: element.images,
                          ...(nextVoice ? { voice: nextVoice } : {}),
                        });
                      }
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className={styles.actions}>
        <button
          type="button"
          className={styles.subtleAction}
          disabled={disabled || value.length >= maxElements}
          onClick={() => {
            rowKeys.markAdd(1);
            commit([
              ...value,
              {
                id: nextElementId(),
                images: [{ url: '' }],
              },
            ]);
          }}
        >
          + Add element
        </button>
        {value.length > 0 && (
          <button
            type="button"
            className={styles.clearBtn}
            disabled={disabled}
            onClick={() => {
              rowKeys.markClear();
              onChange(undefined);
            }}
          >
            Clear elements
          </button>
        )}
      </div>
    </div>
  );
}

export function snapKeyframeSeconds(seconds: number, oneThirdGrid: boolean): number {
  const nonNegative = Math.max(0, seconds);
  if (!oneThirdGrid) return Math.round(nonNegative * 100) / 100;
  return Math.round(nonNegative * 3) / 3;
}

/** Only xAI needs a time. Elsewhere the order places it, and fal and Atlas Cloud refuse `at`. */
export function newKeyframe(count: number, maxSeconds: number, oneThirdGrid: boolean): Keyframe {
  const image = { url: '' };
  return oneThirdGrid
    ? { image, at: snapKeyframeSeconds(Math.min(maxSeconds, count), true) }
    : { image };
}

export function KeyframesEditor({
  value = EMPTY_KEYFRAMES,
  maxKeyframes = 10,
  timed = false,
  snapOneThirdSecond = false,
  duration,
  authenticated,
  filenames,
  assetPreviews,
  onRememberFile,
  onOpenWorkspacePicker,
  disabled = false,
  description,
  compatBadge,
  onChange,
}: {
  value?: Keyframe[];
  maxKeyframes?: number;
  timed?: boolean;
  snapOneThirdSecond?: boolean;
  duration?: number | 'auto';
  authenticated: boolean;
  filenames?: Record<string, string>;
  assetPreviews?: AssetPreviewMap;
  onRememberFile: (file: UploadedReference) => void;
  onOpenWorkspacePicker?: (
    mediaPrefix: WorkspaceAssetMediaPrefix,
    onSelect: (asset: WorkspaceAssetSelection) => void,
  ) => void;
  disabled?: boolean;
  description?: string;
  compatBadge?: ReactNode;
  onChange: (next: Keyframe[] | undefined) => void;
}) {
  const [infoOpen, setInfoOpen] = useState(false);
  const rowKeys = useStableRowKeys(value, 'keyframe');
  const maxSeconds = typeof duration === 'number' && duration > 0 ? duration : 300;

  function commit(next: Keyframe[]) {
    onChange(next.length > 0 ? next : undefined);
  }

  function updateFrames(next: Keyframe[]) {
    rowKeys.markLocalEdit();
    commit(next);
  }

  function move(index: number, delta: number) {
    const next = [...value];
    [next[index], next[index + delta]] = [next[index + delta]!, next[index]!];
    rowKeys.markSwap(index, index + delta);
    commit(next);
  }

  return (
    <div className={`${styles.wide} ${styles.structuredCard}`}>
      <div className={styles.structuredHeader}>
        <div className={styles.label}>
          <span className={styles.labelTitleGroup}>
            <span>Keyframes</span>
            {description && (
              <button
                type="button"
                className={styles.infoBtn}
                data-early-click
                aria-label="About Keyframes"
                title={description}
                aria-expanded={infoOpen}
                onClick={() => setInfoOpen((open) => !open)}
              >
                i
              </button>
            )}
            {compatBadge}
          </span>
          <span className={styles.labelMeta}>
            <span className={styles.metricPill}>
              {value.length} / {maxKeyframes}
            </span>
            <span className={styles.meta}>
              {snapOneThirdSecond
                ? 'Timed (1/3s grid)'
                : timed
                  ? 'Start, End, or seconds'
                  : 'Start / End positions'}
            </span>
          </span>
        </div>
      </div>
      {infoOpen && description && (
        <p className={styles.tooltipPopover} role="note">
          {description}
        </p>
      )}

      {value.length === 0 ? (
        <p className={styles.hint}>
          Anchor start, end, or timed intermediate frames with reference images.
        </p>
      ) : (
        <div className={styles.cardList}>
          {value.map((frame, index) => {
            const rowKey = rowKeys.keys[index]!;
            const posMode =
              frame.at === undefined
                ? 'unset'
                : frame.at === 'start' || frame.at === 'end'
                  ? frame.at
                  : 'seconds';

            return (
              <div className={styles.subCard} key={rowKey}>
                <div className={styles.subCardHead}>
                  <span className={styles.refIndex}>Keyframe {index + 1}</span>
                  <div className={styles.refItemActions}>
                    {value.length > 1 && (
                      <>
                        <button
                          type="button"
                          aria-label={`Move keyframe ${index + 1} up`}
                          disabled={disabled || index === 0}
                          onClick={() => move(index, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          aria-label={`Move keyframe ${index + 1} down`}
                          disabled={disabled || index === value.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          ↓
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove keyframe ${index + 1}`}
                      disabled={disabled}
                      onClick={() => {
                        rowKeys.markRemove(index);
                        commit(value.filter((_, pos) => pos !== index));
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>

                <div className={styles.keyframePositionRow}>
                  <label className={styles.field}>
                    <span className={styles.meta}>Position</span>
                    {snapOneThirdSecond ? (
                      <div className={styles.keyframeSecondsWrap}>
                        <input
                          type="number"
                          aria-label={`Keyframe ${index + 1} timestamp (seconds)`}
                          min={0}
                          max={maxSeconds}
                          step="any"
                          disabled={disabled}
                          value={typeof frame.at === 'number' ? frame.at : 0}
                          onChange={(event) => {
                            const raw = Number(event.target.value);
                            if (!Number.isFinite(raw)) return;
                            const snapped = snapKeyframeSeconds(Math.min(maxSeconds, raw), true);
                            updateFrames(
                              value.map((item, pos) =>
                                pos === index ? { ...item, at: snapped } : item,
                              ),
                            );
                          }}
                        />
                        <span className={styles.meta}>sec (1/3s grid)</span>
                      </div>
                    ) : (
                      <div className={styles.keyframeSecondsWrap}>
                        <select
                          aria-label={`Keyframe ${index + 1} position`}
                          disabled={disabled}
                          value={posMode}
                          onChange={(event) => {
                            const mode = event.target.value;
                            const nextAt: Keyframe['at'] =
                              mode === 'unset'
                                ? undefined
                                : mode === 'start' || mode === 'end'
                                  ? mode
                                  : typeof frame.at === 'number'
                                    ? frame.at
                                    : 0;
                            updateFrames(
                              value.map((item, pos) =>
                                pos === index
                                  ? nextAt === undefined
                                    ? { image: item.image }
                                    : { image: item.image, at: nextAt }
                                  : item,
                              ),
                            );
                          }}
                        >
                          <option value="unset">Order-based (unset)</option>
                          <option value="start">Start</option>
                          <option value="end">End</option>
                          {timed && <option value="seconds">Seconds…</option>}
                        </select>
                        {timed && posMode === 'seconds' && (
                          <input
                            type="number"
                            aria-label={`Keyframe ${index + 1} timestamp (seconds)`}
                            min={0}
                            max={maxSeconds}
                            step="any"
                            disabled={disabled}
                            value={typeof frame.at === 'number' ? frame.at : 0}
                            onChange={(event) => {
                              const raw = Number(event.target.value);
                              if (!Number.isFinite(raw)) return;
                              const clamped = Math.max(0, Math.min(maxSeconds, raw));
                              updateFrames(
                                value.map((item, pos) =>
                                  pos === index ? { ...item, at: clamped } : item,
                                ),
                              );
                            }}
                          />
                        )}
                      </div>
                    )}
                  </label>
                </div>

                <MediaAssetSlot
                  label={`Keyframe ${index + 1} image`}
                  slotKey={rowKey}
                  media="image"
                  value={frame.image}
                  authenticated={authenticated}
                  disabled={disabled}
                  filenames={filenames}
                  assetPreviews={assetPreviews}
                  onRememberFile={onRememberFile}
                  onOpenWorkspacePicker={onOpenWorkspacePicker}
                  showHint={false}
                  onChange={(nextImage) =>
                    updateFrames(
                      value.map((item, pos) =>
                        pos === index ? { ...item, image: nextImage ?? { url: '' } } : item,
                      ),
                    )
                  }
                />
              </div>
            );
          })}
        </div>
      )}

      <div className={styles.actions}>
        <button
          type="button"
          className={styles.subtleAction}
          disabled={disabled || value.length >= maxKeyframes}
          onClick={() => {
            rowKeys.markAdd(1);
            commit([...value, newKeyframe(value.length, maxSeconds, snapOneThirdSecond)]);
          }}
        >
          + Add keyframe
        </button>
        {value.length > 0 && (
          <button
            type="button"
            className={styles.clearBtn}
            disabled={disabled}
            onClick={() => {
              rowKeys.markClear();
              onChange(undefined);
            }}
          >
            Clear keyframes
          </button>
        )}
      </div>
    </div>
  );
}
