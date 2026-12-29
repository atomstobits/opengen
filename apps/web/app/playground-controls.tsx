'use client';

import dynamic from 'next/dynamic';
import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  AssetRef,
  GenerationArguments,
  MediaReference,
  Operation,
  Route,
} from '@media-router/contracts';
import { getGenerationDefinition, promptCharacterCount } from '@media-router/contracts/generation';
import { useEarlyTyping } from './early-typing';
import { usePlaygroundAuthority } from './playground-authority';
import {
  ReferenceUpload,
  revokeLocalPreviewUrl,
  uploadFileToWorkspaceAssets,
  type ReferenceMediaKind,
  type UploadedReference,
} from './reference-upload';
import type { WorkspaceAssetMediaPrefix, WorkspaceAssetSelection } from './workspace-asset-picker';

const MaskBrushModal = dynamic(
  () => import('./mask-brush-modal').then((mod) => mod.MaskBrushModal),
  { ssr: false },
);
const WorkspaceAssetPicker = dynamic(
  () => import('./workspace-asset-picker').then((mod) => mod.WorkspaceAssetPicker),
  { ssr: false },
);
import {
  ElementsEditor,
  KeyframesEditor,
  MediaAssetSlot,
  ShotsEditor,
  SizeInput,
  useStableRowKeys,
  type AssetPreviewMap,
} from './structured-inputs';
import {
  computeControlRouteCompatibility,
  exampleReferencePromptTokens,
  getPlaygroundFields,
  getReferencePromptTags,
  getReferenceTagRouteNote,
  insertPromptToken,
  promptContainsReferenceToken,
  type ArgumentName,
  type PlaygroundField,
  type ReferencePromptTag,
} from './playground-fields';
import styles from './playground-controls.module.css';

const labels: Record<ArgumentName, string> = {
  prompt: 'Prompt',
  script: 'Blender script',
  negativePrompt: 'Negative prompt',
  firstFrame: 'First frame',
  lastFrame: 'Last frame',
  sourceVideo: 'Source video',
  sourceMesh: 'Source 3D mesh (.glb)',
  mask: 'Mask',
  references: 'References',
  duration: 'Duration',
  resolution: 'Resolution',
  size: 'Exact output size',
  aspectRatio: 'Aspect ratio',
  count: 'Output count',
  quality: 'Quality',
  complexity: 'Reasoning complexity',
  outputFormat: 'Output format',
  outputCompression: 'Output compression',
  background: 'Background',
  seed: 'Seed',
  audio: 'Audio',
  draft: 'Draft mode',
  draftJobId: 'Draft job ID',
  codec: 'Codec',
  bitrateMode: 'Bitrate mode',
  promptExpansion: 'Prompt expansion',
  thinkingLevel: 'Thinking level',
  targetLanguage: 'Target language',
  systemPrompt: 'System prompt',
  grounding: 'Grounding',
  targetAudio: 'Target audio',
  layers: 'Layers',
  strength: 'Edit strength',
  keyframes: 'Keyframes',
  shots: 'Shots',
  elements: 'Elements',
  watermark: 'Watermark',
  promptExtend: 'Extend prompt',
  thinking: 'Thinking',
  scale: 'Upscale factor',
  voice: 'Voice',
  speed: 'Speaking speed',
  geometryQuality: 'Geometry quality',
  topology: 'Mesh topology',
  faceCount: 'Target face count',
  texture: 'Generate textures',
  pbr: 'PBR materials',
  textureResolution: 'Texture resolution',
  symmetry: 'Symmetry',
  pose: 'Character pose',
  maxDurationSeconds: 'Max session duration (s)',
  worldPreset: 'World preset',
};
const assets = new Set<ArgumentName>([
  'firstFrame',
  'lastFrame',
  'sourceVideo',
  'sourceMesh',
  'mask',
  'targetAudio',
]);
const structured = new Set<ArgumentName>(['size', 'keyframes', 'shots', 'elements']);
const sliderNumericFields = new Set<ArgumentName>([
  'duration',
  'maxDurationSeconds',
  'count',
  'speed',
  'outputCompression',
  'scale',
  'strength',
]);

function detectDropMediaKind(file: File): ReferenceMediaKind | null {
  const mime = (file.type || '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) return 'document';
  if (
    mime === 'model/gltf-binary' ||
    mime === 'model/gltf+binary' ||
    mime === 'application/gltf-binary' ||
    file.name.toLowerCase().endsWith('.glb')
  ) {
    return 'mesh';
  }
  return null;
}

function mediaPrefixForTypes(
  types: readonly ReferenceMediaKind[],
): WorkspaceAssetMediaPrefix | undefined {
  if (types.length !== 1) return undefined;
  const only = types[0];
  if (only === 'image') return 'image/';
  if (only === 'video') return 'video/';
  if (only === 'audio') return 'audio/';
  if (only === 'document') return 'application/pdf';
  if (only === 'mesh') return 'model/gltf-binary';
  return undefined;
}

function inferReferenceTypeFromMediaType(
  mediaType: string,
  allowed: readonly ReferenceMediaKind[],
): ReferenceMediaKind {
  const lower = mediaType.toLowerCase();
  if (lower.startsWith('image/') && allowed.includes('image')) return 'image';
  if (lower.startsWith('video/') && allowed.includes('video')) return 'video';
  if (lower.startsWith('audio/') && allowed.includes('audio')) return 'audio';
  if (lower === 'application/pdf' && allowed.includes('document')) return 'document';
  if (lower === 'model/gltf-binary' && allowed.includes('mesh')) return 'mesh';
  return allowed[0] ?? 'image';
}

const EMPTY_REFERENCES: MediaReference[] = [];

function ReferencesEditor({
  label = 'References',
  value = EMPTY_REFERENCES,
  modelId,
  operation,
  required,
  authenticated,
  tags,
  prompt,
  exampleTokens,
  routeNote,
  description,
  compatBadge,
  onInsertToken,
  onChange,
  filenames,
  assetPreviews,
  rememberFile,
  onOpenWorkspacePicker,
}: {
  label?: string;
  value?: MediaReference[];
  modelId: string;
  operation: Operation;
  required: boolean;
  authenticated: boolean;
  tags: readonly ReferencePromptTag[];
  prompt?: string;
  exampleTokens: readonly string[];
  routeNote?: string | null;
  description?: string;
  compatBadge?: ReactNode;
  onInsertToken: (token: string) => void;
  onChange: (value: MediaReference[] | undefined) => void;
  filenames: Record<string, string>;
  assetPreviews: AssetPreviewMap;
  rememberFile: (file: UploadedReference) => void;
  onOpenWorkspacePicker: (
    mediaPrefix: WorkspaceAssetMediaPrefix | undefined,
    onSelect: (asset: WorkspaceAssetSelection) => void,
  ) => void;
}) {
  const authority = usePlaygroundAuthority();
  const authorityKey = JSON.stringify(authority);
  const caps = useMemo(
    () => getGenerationDefinition(modelId, operation)!.capabilities.references,
    [modelId, operation],
  );
  const latest = useRef(value);
  latest.current = value;
  const rowKeys = useStableRowKeys(value, 'ref');
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const rememberFileRef = useRef(rememberFile);
  rememberFileRef.current = rememberFile;
  const mountedRef = useRef(true);
  const dropAbortRef = useRef<AbortController | null>(null);
  const dropAttemptRef = useRef(0);
  const [dragActive, setDragActive] = useState(false);
  const [dropBusy, setDropBusy] = useState(false);
  const [dropError, setDropError] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      dropAttemptRef.current += 1;
      dropAbortRef.current?.abort();
      dropAbortRef.current = null;
    };
  }, [modelId, operation, authorityKey]);

  function commit(next: MediaReference[]) {
    latest.current = next;
    onChangeRef.current(next.length ? next : undefined);
  }
  function update(index: number, next: MediaReference) {
    rowKeys.markLocalEdit();
    commit(latest.current.map((reference, position) => (position === index ? next : reference)));
  }
  function move(index: number, direction: number) {
    const next = [...latest.current];
    [next[index], next[index + direction]] = [next[index + direction]!, next[index]!];
    rowKeys.markSwap(index, index + direction);
    commit(next);
  }
  const full = (type: MediaReference['type'], list = latest.current) =>
    list.filter((reference) => reference.type === type).length >= (caps.maximum[type] ?? 50) ||
    list.length >= (caps.totalMaximum ?? 50);

  const limitsSummary = [
    ...Object.entries(caps.maximum).map(([type, maximum]) => `${type} ≤ ${maximum}`),
    ...(caps.totalMaximum !== undefined ? [`total ≤ ${caps.totalMaximum}`] : []),
  ].join(' · ');

  const firstPromptToken = tags.find((entry) => entry.promptToken)?.promptToken ?? null;
  const promptTokenHint =
    exampleTokens.length > 0
      ? ` Reference them in Prompt as ${exampleTokens.join(', ')}${exampleTokens.length === 1 ? ' (by order)' : ' (by order per type)'}.`
      : '';

  async function handleMultiDrop(files: FileList) {
    if (!authenticated || dropBusy) return;
    const dropped = Array.from(files);
    if (!dropped.length) return;
    const controller = new AbortController();
    dropAbortRef.current?.abort();
    dropAbortRef.current = controller;
    const attempt = ++dropAttemptRef.current;
    const isStale = () =>
      !mountedRef.current || controller.signal.aborted || dropAttemptRef.current !== attempt;
    setDropError('');
    setDropBusy(true);
    try {
      const uploadedBatch: Array<{ kind: ReferenceMediaKind; uploaded: UploadedReference }> = [];
      const stagedRefs: MediaReference[] = [];
      for (const file of dropped) {
        if (isStale()) return;
        const kind = detectDropMediaKind(file);
        if (!kind || !caps.types.includes(kind)) {
          throw new Error(`Unsupported reference file type for ${file.name || 'dropped file'}.`);
        }
        if (full(kind, [...latest.current, ...stagedRefs])) {
          throw new Error(`Reference limit reached for ${kind}.`);
        }
        const uploaded = await uploadFileToWorkspaceAssets(file, {
          signal: controller.signal,
          authority,
          expectedMedia: kind,
        });
        if (isStale()) {
          revokeLocalPreviewUrl(uploaded.previewUrl);
          for (const item of uploadedBatch) revokeLocalPreviewUrl(item.uploaded.previewUrl);
          return;
        }
        uploadedBatch.push({ kind, uploaded });
        stagedRefs.push({ type: kind, asset: { assetKey: uploaded.key } });
      }
      if (isStale()) {
        for (const item of uploadedBatch) revokeLocalPreviewUrl(item.uploaded.previewUrl);
        return;
      }
      if (stagedRefs.length) {
        for (const item of uploadedBatch) rememberFileRef.current(item.uploaded);
        rowKeys.markAdd(stagedRefs.length);
        commit([...latest.current, ...stagedRefs]);
      }
    } catch (cause) {
      if (isStale()) return;
      setDropError(cause instanceof Error ? cause.message : 'Could not attach dropped files.');
    } finally {
      if (mountedRef.current && dropAttemptRef.current === attempt) {
        if (dropAbortRef.current === controller) dropAbortRef.current = null;
        setDropBusy(false);
      }
    }
  }

  return (
    <div
      className={`${styles.wide} ${styles.multiDropContainer}`}
      data-drag-active={dragActive ? 'true' : undefined}
      onDragEnter={(event) => {
        if (authenticated && !dropBusy && event.dataTransfer.types.includes('Files')) {
          event.preventDefault();
          setDragActive(true);
        }
      }}
      onDragOver={(event) => {
        if (authenticated && !dropBusy && event.dataTransfer.types.includes('Files')) {
          event.preventDefault();
          setDragActive(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragActive(false);
        }
      }}
      onDrop={(event) => {
        setDragActive(false);
        if (event.defaultPrevented) return;
        const files = event.dataTransfer.files;
        if (!files.length) return;
        event.preventDefault();
        void handleMultiDrop(files);
      }}
    >
      <div className={styles.label}>
        <span className={styles.labelTitleGroup}>
          <span>{label}</span>
          {description && (
            <button
              type="button"
              className={styles.infoBtn}
              data-early-click
              aria-label={'About ' + label}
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
          {required && <span className={styles.required}>required</span>}
          {limitsSummary && <span className={styles.meta}>{limitsSummary}</span>}
        </span>
      </div>
      {infoOpen && description && (
        <p className={styles.tooltipPopover} role="note">
          {description}
        </p>
      )}
      <div className={styles.refToolbar}>
        {caps.types
          .filter((type) => !full(type))
          .map((type) => (
            <ReferenceUpload
              key={type}
              media={type}
              label="new reference"
              multiple={type !== 'document' && (caps.maximum[type] ?? 50) > 1}
              authenticated={authenticated}
              onAttach={(file) => {
                if (full(type, latest.current)) return false;
                rememberFile(file);
                rowKeys.markAdd(1);
                commit([...latest.current, { type, asset: { assetKey: file.key } }]);
              }}
            />
          ))}
        <button
          type="button"
          className={styles.subtleAction}
          disabled={!authenticated || caps.types.every((type) => full(type))}
          title={
            authenticated
              ? 'Reuse an existing private file from your workspace'
              : 'Sign in with generate access to browse workspace assets'
          }
          onClick={() =>
            onOpenWorkspacePicker(mediaPrefixForTypes(caps.types), (selected) => {
              const kind = inferReferenceTypeFromMediaType(selected.mediaType, caps.types);
              if (full(kind, latest.current)) return;
              rememberFile({
                key: selected.assetKey,
                filename: selected.assetKey.split('/').at(-1) ?? selected.assetKey,
                mediaType: selected.mediaType,
                ...(selected.previewUrl ? { previewUrl: selected.previewUrl } : {}),
              });
              rowKeys.markAdd(1);
              commit([...latest.current, { type: kind, asset: { assetKey: selected.assetKey } }]);
            })
          }
        >
          Workspace assets
        </button>
        {caps.types.map((type) => (
          <button
            type="button"
            className={styles.subtleAction}
            key={type}
            disabled={full(type)}
            onClick={() => {
              rowKeys.markAdd(1);
              commit([...latest.current, { type, asset: { url: '' } }]);
            }}
          >
            + Add {type} URL
          </button>
        ))}
      </div>
      {dropBusy && (
        <p className={styles.hint} role="status">
          Uploading dropped reference files…
        </p>
      )}
      {dropError && (
        <p className={styles.error} role="alert">
          {dropError}
        </p>
      )}
      {value.length === 0 && (
        <>
          <p className={styles.hint}>
            {authenticated
              ? `Drag & drop multiple files here, pick from Workspace assets, or add ordered HTTPS URLs.${promptTokenHint}`
              : `Add ordered HTTPS URLs, or sign in to upload private reference files.${promptTokenHint}`}
          </p>
          {routeNote && <p className={styles.hint}>{routeNote}</p>}
        </>
      )}
      {value.length > 0 && (
        <>
          <div className={`${styles.refList} og-private-content`} data-og-private="true">
            {value.map((reference, index) => {
              const rowKey = rowKeys.keys[index]!;
              const tag = tags[index];
              const token = tag?.promptToken ?? null;
              const referenced = token ? promptContainsReferenceToken(prompt, token) : false;
              return (
                <div className={styles.refItem} key={rowKey}>
                  <div className={styles.refItemHead}>
                    {tag && token ? (
                      <button
                        type="button"
                        className={styles.refTokenBtn}
                        aria-pressed={referenced}
                        aria-label={`Insert ${token} in prompt`}
                        title={
                          referenced
                            ? `${token} is in Prompt — click to insert again`
                            : `Insert ${token} into Prompt`
                        }
                        onClick={() => onInsertToken(token)}
                      >
                        {tag.label}
                      </button>
                    ) : (
                      <span className={styles.refIndex}>{tag?.label ?? `#${index + 1}`}</span>
                    )}
                    {caps.types.length > 1 || !caps.types.includes(reference.type) ? (
                      <select
                        className={styles.refRoleSelect}
                        aria-label={`Reference ${index + 1} media role`}
                        value={reference.type}
                        onChange={(event) =>
                          update(index, {
                            ...reference,
                            type: event.target.value as MediaReference['type'],
                          })
                        }
                      >
                        {!caps.types.includes(reference.type) && (
                          <option value={reference.type}>{reference.type} (unsupported)</option>
                        )}
                        {caps.types.map((type) => (
                          <option key={type}>{type}</option>
                        ))}
                      </select>
                    ) : (
                      <span className={styles.refRoleTag}>{reference.type}</span>
                    )}
                    <div className={styles.refItemActions}>
                      {value.length > 1 && (
                        <>
                          <button
                            type="button"
                            aria-label={`Move reference ${index + 1} earlier`}
                            disabled={index === 0}
                            onClick={() => move(index, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            aria-label={`Move reference ${index + 1} later`}
                            disabled={index === value.length - 1}
                            onClick={() => move(index, 1)}
                          >
                            ↓
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove reference ${index + 1}`}
                        onClick={() => {
                          rowKeys.markRemove(index);
                          commit(latest.current.filter((_, position) => position !== index));
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                  <MediaAssetSlot
                    label={`Reference ${index + 1}`}
                    slotKey={rowKey}
                    value={reference.asset}
                    media={reference.type}
                    authenticated={authenticated}
                    filenames={filenames}
                    assetPreviews={assetPreviews}
                    onRememberFile={rememberFile}
                    onOpenWorkspacePicker={(prefix, onSelect) =>
                      onOpenWorkspacePicker(prefix, onSelect)
                    }
                    showHint={false}
                    onChange={(asset) =>
                      update(index, { ...reference, asset: asset ?? { url: '' } })
                    }
                  />
                </div>
              );
            })}
          </div>
          {firstPromptToken && (
            <p className={styles.hint}>
              Click a tag (e.g. <code>{firstPromptToken}</code>) to insert it into Prompt. Order per
              media type sets each tag number.
            </p>
          )}
          {routeNote && <p className={styles.hint}>{routeNote}</p>}
        </>
      )}
    </div>
  );
}

/** The arguments people write as free text. */
export const writtenFields = ['prompt', 'script', 'negativePrompt', 'systemPrompt'] as const;

const isNumeric = ({ name, schema }: PlaygroundField) =>
  schema.type === 'number' || schema.type === 'integer' || name === 'duration';

/** All model/operation arguments use the same parent-owned canonical input as JSON and submission. */
export function CanonicalControls({
  modelId,
  operation,
  route,
  routes,
  value,
  authenticated,
  assetPreviews,
  onRememberFile,
  promptFooter,
  onChange,
  onValidityChange,
}: {
  modelId: string;
  operation: Operation;
  route?: Route;
  routes?: readonly Route[];
  value: GenerationArguments;
  authenticated: boolean;
  assetPreviews?: AssetPreviewMap;
  onRememberFile?: (file: UploadedReference) => void;
  promptFooter?: ReactNode;
  onChange: (value: GenerationArguments) => void;
  onValidityChange?: (valid: boolean) => void;
}) {
  const fields = useMemo(
    () => getPlaygroundFields(modelId, operation, route, routes),
    [modelId, operation, route, routes],
  );
  // Defer free-text prompt fields so typing never blocks keystroke INP while still preserving
  // prompt-length route compatibility checks once the keystroke paints.
  const { prompt: _p, negativePrompt: _np, systemPrompt: _sp, ...nonTextArgs } = value;
  const nonTextArgsKey = JSON.stringify(nonTextArgs);
  const deferredPrompt = useDeferredValue(value.prompt);
  const deferredNegativePrompt = useDeferredValue(value.negativePrompt);
  const deferredSystemPrompt = useDeferredValue(value.systemPrompt);
  const compatibilityArgs = useMemo(
    () => ({
      ...nonTextArgs,
      ...(deferredPrompt !== undefined ? { prompt: deferredPrompt } : {}),
      ...(deferredNegativePrompt !== undefined ? { negativePrompt: deferredNegativePrompt } : {}),
      ...(deferredSystemPrompt !== undefined ? { systemPrompt: deferredSystemPrompt } : {}),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nonTextArgsKey, deferredPrompt, deferredNegativePrompt, deferredSystemPrompt],
  );
  const compatibility = useMemo(
    () =>
      computeControlRouteCompatibility({
        modelId,
        operation,
        route,
        routes,
        args: compatibilityArgs,
      }),
    [modelId, operation, route, routes, compatibilityArgs],
  );
  const prefix = useId();
  const definition = useMemo(
    () => getGenerationDefinition(modelId, operation),
    [modelId, operation],
  );
  const promptField = fields.find((field) => field.name === 'prompt');
  const routePromptMax = promptField?.schema.maxLength;
  const promptLimit =
    typeof routePromptMax === 'number' ? routePromptMax : definition?.promptMaximum;
  const [filenames, setFilenames] = useState<Record<string, string>>({});
  const [localPreviews, setLocalPreviews] = useState<AssetPreviewMap>({});
  const [openTooltip, setOpenTooltip] = useState<ArgumentName | null>(null);
  const [customVoiceMode, setCustomVoiceMode] = useState(false);
  const [maskModalOpen, setMaskModalOpen] = useState(false);
  const [sizePending, setSizePending] = useState(false);
  const [pickerState, setPickerState] = useState<{
    mediaPrefix?: WorkspaceAssetMediaPrefix;
    onSelect: (asset: WorkspaceAssetSelection) => void;
  } | null>(null);

  const mergedPreviews = useMemo<AssetPreviewMap>(
    () => ({ ...localPreviews, ...assetPreviews }),
    [localPreviews, assetPreviews],
  );

  const latestInput = useRef(value);
  latestInput.current = value;
  const controls = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const promptSelection = useRef<{ start: number; end: number } | null>(null);
  const lastLocalPrompt = useRef(value.prompt);
  if (value.prompt !== lastLocalPrompt.current) {
    lastLocalPrompt.current = value.prompt;
    promptSelection.current = null;
  }

  useEffect(() => {
    onValidityChange?.(!sizePending);
  }, [sizePending, onValidityChange]);

  const rememberFile = (file: UploadedReference) => {
    setFilenames((current) => ({ ...current, [file.key]: file.filename }));
    if (file.previewUrl) {
      setLocalPreviews((current) => ({
        ...current,
        [file.key]: {
          previewUrl: file.previewUrl!,
          mediaType: file.mediaType ?? 'application/octet-stream',
        },
      }));
    }
    onRememberFile?.(file);
  };

  const { allowed, primaryFields, advancedFields } = useMemo(
    () => ({
      allowed: new Set(fields.map((field) => field.name)),
      primaryFields: fields.filter((field) => !field.advanced),
      advancedFields: fields.filter((field) => field.advanced),
    }),
    [fields],
  );
  const unsupported = Object.keys(value).filter((name) => !allowed.has(name as ArgumentName));
  const activeAdvancedCount = advancedFields.filter(
    (field) => value[field.name] !== undefined,
  ).length;
  const hasAssetRef = (asset?: AssetRef) =>
    Boolean(asset && (asset.assetKey?.trim() || asset.url?.trim()));
  const hasFirstFrame = hasAssetRef(value.firstFrame);
  const hasLastFrame = hasAssetRef(value.lastFrame);
  const hasSourceVideo = hasAssetRef(value.sourceVideo);
  const { referenceTags, promptRefTokens, exampleTokens, routeNote } = useMemo(() => {
    const tagContext = { route, hasFirstFrame, hasLastFrame, hasSourceVideo };
    const tags = getReferencePromptTags(modelId, operation, value.references, tagContext);
    return {
      referenceTags: tags,
      promptRefTokens: tags
        .map((entry) => entry.promptToken)
        .filter((token): token is string => Boolean(token)),
      exampleTokens: exampleReferencePromptTokens(modelId, operation, tagContext),
      routeNote: getReferenceTagRouteNote(modelId, operation, value.references, tagContext),
    };
  }, [modelId, operation, value.references, route, hasFirstFrame, hasLastFrame, hasSourceVideo]);

  const firstImageRef = value.references?.find((entry) => entry.type === 'image');
  const firstImagePreviewUrl = firstImageRef?.asset.assetKey
    ? mergedPreviews[firstImageRef.asset.assetKey]?.previewUrl
    : firstImageRef?.asset.url;

  function set(name: ArgumentName, next: unknown) {
    const changed = { ...latestInput.current, [name]: next };
    if (next === undefined) delete changed[name];
    if ((name === 'resolution' || name === 'aspectRatio') && next !== undefined) {
      delete changed.size;
    }
    latestInput.current = changed;
    onChange(changed);
  }

  function setSizeExclusive(nextSize: { width: number; height: number } | undefined) {
    const changed = { ...latestInput.current };
    if (nextSize === undefined) {
      delete changed.size;
    } else {
      changed.size = nextSize;
      delete changed.resolution;
      delete changed.aspectRatio;
    }
    latestInput.current = changed;
    onChange(changed);
  }

  useEarlyTyping(controls, (text, field) => {
    const item = fields.find(({ name }) => name === field.name);
    if (!item) return;
    if (item.name === 'prompt') lastLocalPrompt.current = text;
    // An early exact size is in place by now. It comes after the resolution in the form.
    if ((item.name === 'resolution' || item.name === 'aspectRatio') && latestInput.current.size)
      return;
    set(
      item.name,
      item.choices?.find((choice) => String(choice) === text) ??
        (isNumeric(item) && text && text !== 'auto' ? Number(text) : text || undefined),
    );
  });

  function insertReferenceToken(token: string) {
    const { text, caret } = insertPromptToken(
      latestInput.current.prompt,
      token,
      promptSelection.current,
    );
    if (
      promptLimit != null &&
      promptCharacterCount(modelId, operation, text, route) > promptLimit
    ) {
      return;
    }
    lastLocalPrompt.current = text;
    set('prompt', text);
    promptSelection.current = { start: caret, end: caret };
    requestAnimationFrame(() => {
      const element = promptRef.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(caret, caret);
    });
  }

  function rememberPromptSelection(element: HTMLTextAreaElement) {
    promptSelection.current = {
      start: element.selectionStart ?? element.value.length,
      end: element.selectionEnd ?? element.value.length,
    };
  }

  function renderCompatBadge(field: PlaygroundField): ReactNode {
    if (route !== undefined || compatibility.totalEligible <= 1) return null;
    const info = compatibility.byField[field.name];
    if (!info || info.supportedCount >= compatibility.totalEligible) return null;
    const fieldLabel = field.label ?? labels[field.name];
    let subject = fieldLabel.toLowerCase();
    if (field.name === 'resolution' && value.resolution) subject = value.resolution;
    else if (field.name === 'duration' && typeof value.duration === 'number')
      subject = `${value.duration}s`;
    const badgeText = `${info.supportedCount} of ${compatibility.totalEligible} routes support ${subject}`;
    return (
      <span className={info.supportedCount === 0 ? styles.compatBadgeWarn : styles.compatBadge}>
        {badgeText}
      </span>
    );
  }

  function renderField(field: PlaygroundField) {
    const { name } = field;
    const current = value[name];
    const fieldLabel = field.label ?? labels[name];
    const compatBadge = renderCompatBadge(field);

    if (name === 'references')
      return (
        <ReferencesEditor
          key={name}
          label={fieldLabel}
          modelId={modelId}
          operation={operation}
          required={field.required}
          value={value.references}
          authenticated={authenticated}
          tags={referenceTags}
          prompt={value.prompt}
          exampleTokens={exampleTokens}
          routeNote={routeNote}
          description={field.description}
          compatBadge={compatBadge}
          onInsertToken={insertReferenceToken}
          filenames={filenames}
          assetPreviews={mergedPreviews}
          rememberFile={rememberFile}
          onOpenWorkspacePicker={(mediaPrefix, onSelect) =>
            setPickerState({ mediaPrefix, onSelect })
          }
          onChange={(next) => set(name, next)}
        />
      );
    if (assets.has(name))
      return (
        <div className={styles.wide} key={name}>
          <div className={styles.label}>
            <span className={styles.labelTitleGroup}>
              <span>{fieldLabel}</span>
              {field.description && (
                <button
                  type="button"
                  className={styles.infoBtn}
                  data-early-click
                  aria-label={`About ${fieldLabel}`}
                  title={field.description}
                  aria-expanded={openTooltip === name}
                  onClick={() => setOpenTooltip((open) => (open === name ? null : name))}
                >
                  i
                </button>
              )}
              {compatBadge}
            </span>
            {field.required && <span className={styles.required}>required</span>}
          </div>
          {openTooltip === name && field.description && (
            <p className={styles.tooltipPopover} role="note">
              {field.description}
            </p>
          )}
          <MediaAssetSlot
            label={fieldLabel}
            value={current as AssetRef | undefined}
            media={
              name === 'sourceVideo'
                ? 'video'
                : name === 'targetAudio'
                  ? 'audio'
                  : name === 'sourceMesh'
                    ? 'mesh'
                    : 'image'
            }
            authenticated={authenticated}
            filenames={filenames}
            assetPreviews={mergedPreviews}
            onRememberFile={rememberFile}
            onOpenWorkspacePicker={(mediaPrefix, onSelect) =>
              setPickerState({ mediaPrefix, onSelect })
            }
            onOpenMaskBrush={name === 'mask' ? () => setMaskModalOpen(true) : undefined}
            onChange={(next) => set(name, next)}
          />
        </div>
      );
    if (structured.has(name)) {
      if (name === 'size') {
        return (
          <SizeInput
            key={name}
            value={value.size}
            modelId={modelId}
            description={field.description}
            compatBadge={compatBadge}
            onChange={(nextSize) => setSizeExclusive(nextSize)}
            onPendingChange={setSizePending}
          />
        );
      }
      if (name === 'shots') {
        return (
          <ShotsEditor
            key={name}
            value={value.shots}
            targetDuration={value.duration}
            description={field.description}
            compatBadge={compatBadge}
            onChange={(next) => set('shots', next)}
          />
        );
      }
      if (name === 'elements') {
        return (
          <ElementsEditor
            key={name}
            value={value.elements}
            maxElements={route?.adapter === 'fal' && modelId.startsWith('kling/') ? 7 : 15}
            authenticated={authenticated}
            prompt={value.prompt}
            filenames={filenames}
            assetPreviews={mergedPreviews}
            description={field.description}
            compatBadge={compatBadge}
            onRememberFile={rememberFile}
            onInsertPromptTag={insertReferenceToken}
            onOpenWorkspacePicker={(mediaPrefix, onSelect) =>
              setPickerState({ mediaPrefix, onSelect })
            }
            onChange={(next) => set('elements', next)}
          />
        );
      }
      return (
        <KeyframesEditor
          key={name}
          value={value.keyframes}
          maxKeyframes={definition?.capabilities.frames.keyframesMaximum ?? 10}
          timed={Boolean(definition?.capabilities.frames.timed)}
          snapOneThirdSecond={modelId === 'xai/grok-imagine-video-1.5'}
          duration={value.duration}
          authenticated={authenticated}
          filenames={filenames}
          assetPreviews={mergedPreviews}
          description={field.description}
          compatBadge={compatBadge}
          onRememberFile={rememberFile}
          onOpenWorkspacePicker={(mediaPrefix, onSelect) =>
            setPickerState({ mediaPrefix, onSelect })
          }
          onChange={(next) => set('keyframes', next)}
        />
      );
    }

    const defaultLabel =
      field.schema.default !== undefined ? String(field.schema.default) : undefined;
    const multiline = writtenFields.some((field) => field === name);
    const placeholder =
      field.placeholder ??
      (name === 'prompt'
        ? 'Describe what you want to create…'
        : name === 'negativePrompt'
          ? 'Describe what to avoid…'
          : name === 'systemPrompt'
            ? 'Optional system instructions…'
            : defaultLabel
              ? `Default (${defaultLabel})`
              : 'Default');
    const numeric = isNumeric(field);
    const early = { 'data-early-typing': true, autoComplete: 'off', name };
    const choices = field.choices;
    const missingChoice =
      current !== undefined && choices && !choices.includes(current as string | number | boolean);
    const id = `${prefix}-${name}`;
    const audioMode =
      name === 'audio' ? (field.audioMode ?? definition?.capabilities.audio) : undefined;
    const isBooleanSwitch =
      field.schema.type === 'boolean' ||
      (name === 'promptExpansion' && field.promptExpansionType === 'boolean') ||
      (name === 'audio' && audioMode === 'switchable');
    const isSliderControl =
      !choices && sliderNumericFields.has(name) && (name !== 'count' || (field.maximum ?? 1) > 1);

    const promptMax = name === 'prompt' ? (promptLimit ?? 32_000) : undefined;
    const promptLen =
      name === 'prompt' && typeof current === 'string'
        ? promptCharacterCount(modelId, operation, current, route)
        : 0;
    const promptRatio = promptMax && promptMax > 0 ? promptLen / promptMax : 0;

    const isAlwaysOnAudio = name === 'audio' && audioMode === 'always-on';
    const hasExplicitBooleanDefault = isBooleanSwitch && typeof field.schema.default === 'boolean';
    const isTriStateBoolean = isBooleanSwitch && !hasExplicitBooleanDefault;
    const labelId = `${id}-label`;

    return (
      <div className={multiline ? styles.wide : styles.field} key={name}>
        <div className={styles.label}>
          <span className={styles.labelTitleGroup}>
            {isAlwaysOnAudio || isTriStateBoolean ? (
              <span id={labelId} className={styles.labelText}>
                {fieldLabel}
              </span>
            ) : (
              <label htmlFor={id} className={styles.labelText}>
                {fieldLabel}
              </label>
            )}
            {field.description && (
              <button
                type="button"
                className={styles.infoBtn}
                data-early-click
                aria-label={`About ${fieldLabel}`}
                title={field.description}
                aria-expanded={openTooltip === name}
                onClick={() => setOpenTooltip((open) => (open === name ? null : name))}
              >
                i
              </button>
            )}
            {compatBadge}
          </span>
          {field.required ? (
            <span className={styles.required}>required</span>
          ) : defaultLabel ? (
            <span className={styles.meta}>Default: {defaultLabel}</span>
          ) : null}
        </div>
        {openTooltip === name && field.description && (
          <p className={styles.tooltipPopover} role="note">
            {field.description}
          </p>
        )}

        {isAlwaysOnAudio ? (
          <div className={styles.capabilityRow}>
            <span
              className={styles.capabilityPill}
              title="Audio is always generated by this model and cannot be disabled."
            >
              Native audio included
            </span>
          </div>
        ) : isBooleanSwitch ? (
          hasExplicitBooleanDefault ? (
            <div className={styles.switchRow}>
              {(() => {
                const defaultBool = field.schema.default as boolean;
                const checked = typeof current === 'boolean' ? current : defaultBool;
                return (
                  <>
                    <button
                      id={id}
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      aria-label={fieldLabel}
                      className={styles.switchControl}
                      onClick={() => set(name, !checked)}
                    >
                      <span className={styles.switchTrack}>
                        <span className={styles.switchThumb} />
                      </span>
                      <span className={styles.switchState}>
                        {current === undefined
                          ? defaultBool
                            ? 'On (default)'
                            : 'Off (default)'
                          : current
                            ? 'On'
                            : 'Off'}
                      </span>
                    </button>
                    {current !== undefined && (
                      <button
                        type="button"
                        className={styles.resetInlineBtn}
                        onClick={() => set(name, undefined)}
                      >
                        Reset
                      </button>
                    )}
                  </>
                );
              })()}
            </div>
          ) : (
            <div className={styles.chipRow} role="group" aria-labelledby={labelId} data-early-click>
              {(
                [
                  {
                    label: 'Default',
                    value: undefined,
                    title: 'Omit this parameter and use the selected route/provider default.',
                  },
                  { label: 'On', value: true, title: `Set ${fieldLabel} to On` },
                  { label: 'Off', value: false, title: `Set ${fieldLabel} to Off` },
                ] as const
              ).map((option) => (
                <button
                  key={option.label}
                  type="button"
                  className={styles.chipBtn}
                  aria-pressed={current === option.value}
                  disabled={current === option.value}
                  title={
                    current === option.value
                      ? fieldLabel + ' · ' + option.label + ' selected'
                      : option.title
                  }
                  onClick={() => set(name, option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )
        ) : name === 'voice' && field.voicePresets ? (
          (() => {
            const presets = field.voicePresets;
            const currentStr = typeof current === 'string' ? current : '';
            const isCustom =
              customVoiceMode || (currentStr.length > 0 && !presets.includes(currentStr));
            return (
              <div className={styles.voiceRow}>
                {isCustom ? (
                  <input
                    id={id}
                    type="text"
                    aria-label={fieldLabel}
                    value={currentStr}
                    placeholder="Enter custom voice ID…"
                    onChange={(event) => set(name, event.target.value || undefined)}
                  />
                ) : (
                  <select
                    id={id}
                    {...early}
                    aria-label={fieldLabel}
                    value={currentStr}
                    onChange={(event) => set(name, event.target.value || undefined)}
                  >
                    <option value="">{placeholder}</option>
                    {presets.map((preset) => (
                      <option key={preset} value={preset}>
                        {preset}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className={styles.subtleAction}
                  onClick={() => {
                    if (isCustom) {
                      setCustomVoiceMode(false);
                      if (currentStr && !presets.includes(currentStr)) {
                        set(name, presets[0]);
                      }
                    } else {
                      setCustomVoiceMode(true);
                    }
                  }}
                >
                  {isCustom ? 'Use presets' : 'Custom voice ID…'}
                </button>
              </div>
            );
          })()
        ) : isSliderControl ? (
          (() => {
            const sessionCaps =
              name === 'maxDurationSeconds' ? definition?.capabilities.session : undefined;
            const min =
              field.minimum ??
              (name === 'maxDurationSeconds'
                ? (sessionCaps?.minBillableSeconds ?? 1)
                : name === 'count'
                  ? 1
                  : name === 'speed'
                    ? 0.25
                    : name === 'scale'
                      ? 1
                      : 0);
            const max =
              field.maximum ??
              (name === 'maxDurationSeconds'
                ? (sessionCaps?.maxDurationSeconds ?? 120)
                : name === 'outputCompression'
                  ? 100
                  : name === 'speed'
                    ? 4
                    : name === 'scale'
                      ? 8
                      : 1);
            const step =
              field.schema.type === 'integer' ||
              name === 'count' ||
              name === 'outputCompression' ||
              name === 'maxDurationSeconds' ||
              (name === 'duration' && definition?.capabilities.duration?.integer)
                ? 1
                : name === 'speed' || name === 'strength'
                  ? 0.05
                  : name === 'scale'
                    ? 0.5
                    : 0.01;
            const fallbackNum =
              typeof field.schema.default === 'number'
                ? field.schema.default
                : name === 'maxDurationSeconds'
                  ? (sessionCaps?.defaultMaxDurationSeconds ?? Math.min(60, max))
                  : name === 'speed'
                    ? 1
                    : min;
            const numericVal = typeof current === 'number' ? current : fallbackNum;
            const durationPills =
              name === 'duration' ? (field.durationConstraint?.quickPills ?? []) : [];
            const sessionDurationPills =
              name === 'maxDurationSeconds'
                ? [...new Set([min, 15, 30, 60, 120, 180, 300, max])]
                    .filter((sec) => sec >= min && sec <= max)
                    .sort((a, b) => a - b)
                : [];
            const speedPills =
              name === 'speed' ? [0.75, 1, 1.25, 1.5].filter((v) => v >= min && v <= max) : [];
            return (
              <div className={styles.sliderStack}>
                <div className={styles.sliderRow}>
                  <input
                    type="range"
                    {...early}
                    className={`${styles.rangeSlider} ph-no-deadclick`}
                    aria-label={`${fieldLabel} slider`}
                    min={min}
                    max={max}
                    step={step}
                    disabled={name === 'duration' && current === 'auto'}
                    value={Math.min(max, Math.max(min, numericVal))}
                    onChange={(event) => set(name, Number(event.target.value))}
                  />
                  <input
                    id={id}
                    type="number"
                    {...early}
                    className={styles.sliderNumber}
                    aria-label={fieldLabel}
                    min={min}
                    max={max}
                    step={step}
                    placeholder={placeholder}
                    disabled={name === 'duration' && current === 'auto'}
                    value={typeof current === 'number' ? current : ''}
                    onChange={(event) =>
                      set(name, event.target.value === '' ? undefined : Number(event.target.value))
                    }
                  />
                  {current !== undefined && (
                    <button
                      type="button"
                      className={styles.resetInlineBtn}
                      onClick={() => set(name, undefined)}
                    >
                      Reset
                    </button>
                  )}
                </div>
                {(durationPills.length > 0 ||
                  sessionDurationPills.length > 0 ||
                  speedPills.length > 0 ||
                  (name === 'duration' && field.durationConstraint?.supportsAuto)) && (
                  <div className={styles.chipRow} data-early-click>
                    {durationPills.map((pill) => {
                      const supportedRoutes =
                        field.durationConstraint?.supportedRouteIdsByValue[pill]?.length;
                      return (
                        <button
                          key={pill}
                          type="button"
                          className={`${styles.chipBtn}${current === pill ? ' ph-no-deadclick' : ''}`}
                          aria-pressed={current === pill}
                          title={
                            supportedRoutes && route === undefined
                              ? `${supportedRoutes} route${supportedRoutes === 1 ? '' : 's'} list ${pill}s preset`
                              : undefined
                          }
                          onClick={() => set(name, pill)}
                        >
                          {pill}s
                        </button>
                      );
                    })}
                    {sessionDurationPills.map((pill) => (
                      <button
                        key={pill}
                        type="button"
                        className={`${styles.chipBtn}${numericVal === pill ? ' ph-no-deadclick' : ''}`}
                        aria-pressed={numericVal === pill}
                        onClick={() => set(name, pill)}
                      >
                        {pill}s
                      </button>
                    ))}
                    {name === 'duration' && field.durationConstraint?.supportsAuto && (
                      <button
                        type="button"
                        className={styles.chipBtn}
                        aria-pressed={current === 'auto'}
                        onClick={() => set(name, current === 'auto' ? undefined : 'auto')}
                      >
                        Auto
                      </button>
                    )}
                    {speedPills.map((pill) => (
                      <button
                        key={pill}
                        type="button"
                        className={`${styles.chipBtn}${current === pill ? ' ph-no-deadclick' : ''}`}
                        aria-pressed={current === pill}
                        onClick={() => set(name, pill)}
                      >
                        {pill}×
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })()
        ) : name === 'seed' ? (
          <div className={styles.seedRow}>
            <input
              id={id}
              aria-label={fieldLabel}
              type="number"
              {...early}
              min={-1}
              step={1}
              placeholder={placeholder}
              value={typeof current === 'number' ? current : ''}
              onChange={(event) =>
                set(name, event.target.value === '' ? undefined : Number(event.target.value))
              }
            />
            <button
              type="button"
              className={styles.subtleAction}
              onClick={() => set('seed', Math.floor(Math.random() * 2_147_483_648))}
            >
              Randomize
            </button>
            {current !== undefined && (
              <button
                type="button"
                className={styles.resetInlineBtn}
                onClick={() => set('seed', undefined)}
              >
                Clear
              </button>
            )}
          </div>
        ) : choices ? (
          <div className={styles.selectStack}>
            <select
              id={id}
              {...early}
              aria-label={fieldLabel}
              required={field.required}
              value={current === undefined ? '' : String(current)}
              onChange={(event) =>
                set(
                  name,
                  event.target.value === ''
                    ? undefined
                    : (choices.find((choice) => String(choice) === event.target.value) ?? current),
                )
              }
            >
              <option value="">
                {name === 'targetLanguage' ? 'Choose language' : placeholder}
              </option>
              {missingChoice && (
                <option value={String(current)}>{String(current)} (not supported here)</option>
              )}
              {choices.map((choice) => (
                <option key={JSON.stringify(choice)} value={String(choice)}>
                  {typeof choice === 'boolean'
                    ? choice
                      ? 'On'
                      : 'Off'
                    : name === 'duration' && typeof choice === 'number'
                      ? `${choice}s`
                      : name === 'duration' && choice === 'auto'
                        ? 'Auto'
                        : name === 'targetLanguage'
                          ? (new Intl.DisplayNames(['en'], { type: 'language' }).of(
                              String(choice),
                            ) ?? String(choice))
                          : String(choice)}
                </option>
              ))}
            </select>
            {name === 'duration' && field.durationConstraint?.supportsAuto && (
              <button
                type="button"
                className={styles.chipBtn}
                aria-pressed={current === 'auto'}
                onClick={() => set(name, current === 'auto' ? undefined : 'auto')}
              >
                Auto
              </button>
            )}
          </div>
        ) : multiline ? (
          <>
            <textarea
              ref={name === 'prompt' ? promptRef : undefined}
              data-early-typing
              autoComplete="off"
              name={name}
              id={id}
              className="og-private-content"
              data-og-private="true"
              aria-label={fieldLabel}
              required={field.required}
              rows={name === 'script' ? 12 : name === 'prompt' ? 3 : 2}
              spellCheck={name === 'script' ? false : undefined}
              value={(current as string) ?? ''}
              placeholder={placeholder}
              onSelect={
                name === 'prompt'
                  ? (event) => rememberPromptSelection(event.currentTarget)
                  : undefined
              }
              onKeyUp={
                name === 'prompt'
                  ? (event) => rememberPromptSelection(event.currentTarget)
                  : undefined
              }
              onClick={
                name === 'prompt'
                  ? (event) => rememberPromptSelection(event.currentTarget)
                  : undefined
              }
              onBlur={
                name === 'prompt'
                  ? (event) => rememberPromptSelection(event.currentTarget)
                  : undefined
              }
              onChange={(event) => {
                const nextPrompt = event.target.value === '' ? undefined : event.target.value;
                if (name === 'prompt') {
                  lastLocalPrompt.current = nextPrompt;
                  rememberPromptSelection(event.currentTarget);
                }
                set(name, nextPrompt);
              }}
            />
            {name === 'prompt' && promptMax !== undefined && (
              <div className={styles.promptCounterRow}>
                <span
                  className={
                    promptRatio > 1
                      ? styles.charCounterDanger
                      : promptRatio >= 0.85
                        ? styles.charCounterWarn
                        : styles.charCounter
                  }
                >
                  {promptLen.toLocaleString('en-US')} / {promptMax.toLocaleString('en-US')}
                </span>
              </div>
            )}
          </>
        ) : (
          <input
            id={id}
            aria-label={fieldLabel}
            required={field.required}
            type={numeric && current !== 'auto' ? 'number' : 'text'}
            {...(numeric && early)}
            value={(current as string | number) ?? ''}
            placeholder={placeholder}
            min={field.minimum}
            max={field.maximum}
            step={
              field.schema.type === 'integer' ||
              (name === 'duration' && definition?.capabilities.duration?.integer)
                ? 1
                : 'any'
            }
            onChange={(event) =>
              set(
                name,
                event.target.value === ''
                  ? undefined
                  : numeric && event.target.value !== 'auto'
                    ? Number(event.target.value)
                    : event.target.value,
              )
            }
          />
        )}
        {name === 'prompt' && promptRefTokens.length > 0 && (
          <div
            className={styles.refPromptBar}
            role="group"
            aria-label="Insert reference tag into prompt"
          >
            <span className={styles.refPromptLabel}>Reference in prompt:</span>
            <div className={styles.refPromptChips}>
              {promptRefTokens.map((token, index) => {
                const referenced = promptContainsReferenceToken(value.prompt, token);
                return (
                  <button
                    key={`${token}-${index}`}
                    type="button"
                    className={styles.refPromptChip}
                    aria-pressed={referenced}
                    title={
                      referenced
                        ? `${token} is in Prompt — click to insert again`
                        : `Insert ${token} into Prompt`
                    }
                    onClick={() => insertReferenceToken(token)}
                  >
                    {token}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {name === (promptField ? 'prompt' : 'script') && promptFooter}
        {name === 'audio' &&
          audioMode &&
          audioMode !== 'switchable' &&
          audioMode !== 'always-on' && (
            <span className={styles.hint}>
              {audioMode === 'unsupported'
                ? 'Unsupported by this model.'
                : 'Audio control is unverified.'}
            </span>
          )}
        {name === 'count' && field.maximum !== undefined && (
          <label className={styles.hint} htmlFor={id}>
            Max {field.maximum} output{field.maximum === 1 ? '' : 's'} per request.
          </label>
        )}
      </div>
    );
  }

  return (
    <div className={styles.controls} ref={controls}>
      <div className={styles.grid}>{primaryFields.map(renderField)}</div>
      {advancedFields.length > 0 && (
        <details className={styles.advanced}>
          <summary>
            <span>Additional settings</span>
            <span className={styles.summaryBadge}>
              {activeAdvancedCount > 0 ? `${activeAdvancedCount} set` : `${advancedFields.length}`}
            </span>
          </summary>
          <div className={styles.grid}>{advancedFields.map(renderField)}</div>
        </details>
      )}
      {unsupported.length > 0 && (
        <div className={styles.unsupported} role="alert">
          <p>
            These saved arguments are incompatible with this model/operation. Remove them before
            quoting.
          </p>
          {unsupported.map((name) => (
            <div className={styles.field} key={name}>
              <code>
                {name}: {JSON.stringify(value[name as ArgumentName])}
              </code>
              <div className={styles.actions}>
                <button type="button" onClick={() => set(name as ArgumentName, undefined)}>
                  Remove {name}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {Boolean(pickerState) && (
        <WorkspaceAssetPicker
          open
          mediaPrefix={pickerState?.mediaPrefix}
          previewCache={mergedPreviews}
          onClose={() => setPickerState(null)}
          onSelect={(asset) => {
            pickerState?.onSelect(asset);
            setPickerState(null);
          }}
        />
      )}

      {maskModalOpen && (
        <MaskBrushModal
          open
          referencePreviewUrl={firstImagePreviewUrl}
          onClose={() => setMaskModalOpen(false)}
          onComplete={(uploaded) => {
            rememberFile(uploaded);
            set('mask', { assetKey: uploaded.key });
          }}
        />
      )}
    </div>
  );
}
