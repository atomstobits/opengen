'use client';

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  AssetRef,
  GenerationArguments,
  MediaReference,
  Operation,
  Route,
} from '@media-router/contracts';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import { ReferenceUpload, type UploadedReference } from './reference-upload';
import {
  exampleReferencePromptTokens,
  getPlaygroundFields,
  getReferencePromptTags,
  getReferenceTagRouteNote,
  insertPromptToken,
  parseStructuredArgument,
  promptContainsReferenceToken,
  type ArgumentName,
  type PlaygroundField,
  type ReferencePromptTag,
} from './playground-fields';
import styles from './playground-controls.module.css';

const labels: Record<ArgumentName, string> = {
  prompt: 'Prompt',
  negativePrompt: 'Negative prompt',
  firstFrame: 'First frame',
  lastFrame: 'Last frame',
  sourceVideo: 'Source video',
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
};
const assets = new Set<ArgumentName>([
  'firstFrame',
  'lastFrame',
  'sourceVideo',
  'mask',
  'targetAudio',
]);
const structured = new Set<ArgumentName>(['size', 'keyframes', 'shots', 'elements']);
const examples: Partial<Record<ArgumentName, unknown>> = {
  size: { width: 1024, height: 1024 },
  keyframes: [{ image: { url: 'https://example.com/frame.png' }, at: 'start' }],
  shots: [{ prompt: 'A slow tracking shot', duration: 5 }],
  elements: [
    {
      id: 'character-1',
      images: [{ assetKey: 'your-ready-input-key' }],
      description: 'Main character',
    },
  ],
};

function AssetEditor({
  label,
  value,
  onChange,
  media,
  authenticated,
  filenames,
  rememberFile,
  showHint = true,
}: {
  label: string;
  value?: AssetRef;
  onChange: (value: AssetRef | undefined) => void;
  media: 'image' | 'video' | 'audio' | 'document';
  authenticated: boolean;
  filenames: Record<string, string>;
  rememberFile: (file: UploadedReference) => void;
  showHint?: boolean;
}) {
  const mode = value && 'assetKey' in value ? 'owned' : 'url';
  const hasValue = Boolean(value?.url || value?.assetKey);
  const id = useId();
  let identity = value?.assetKey
    ? (filenames[value.assetKey] ?? value.assetKey.split('/').at(-1))
    : undefined;
  if (value?.url) {
    try {
      const source = new URL(value.url);
      if (source.protocol === 'https:')
        identity = decodeURIComponent(
          source.pathname.split('/').filter(Boolean).at(-1) ?? source.hostname,
        );
    } catch {
      // The canonical validator reports incomplete or malformed URLs.
    }
  }
  return (
    <div className={styles.assetBox}>
      <div className={styles.assetRow}>
        {media !== 'document' && (
          <ReferenceUpload
            media={media}
            label={label}
            contextKey={`${label}:${JSON.stringify(value)}`}
            authenticated={authenticated}
            onAttach={(file) => {
              rememberFile(file);
              onChange({ assetKey: file.key });
            }}
          />
        )}
        <select
          className={styles.assetMode}
          aria-label={`${label} source`}
          value={mode}
          onChange={(event) =>
            onChange(event.target.value === 'owned' ? { assetKey: '' } : { url: '' })
          }
        >
          <option value="url">URL</option>
          <option value="owned">Input key</option>
        </select>
        <input
          id={id}
          className={styles.assetInput}
          aria-label={`${label} ${mode === 'owned' ? 'owned input key' : 'URL'}`}
          type={mode === 'url' ? 'url' : 'text'}
          autoComplete="off"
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
            onClick={() => onChange(undefined)}
          >
            Clear
          </button>
        )}
      </div>
      {identity ? (
        <p className={styles.attachment}>
          <strong>{identity}</strong>
          <span className={styles.meta}>
            {mode === 'owned' ? 'Private workspace input' : 'External URL'}
          </span>
        </p>
      ) : (
        showHint && (
          <p className={styles.hint}>
            {authenticated
              ? 'Drop or paste a private file, or provide an HTTPS URL.'
              : 'Paste an HTTPS URL, or sign in to upload a private file.'}
          </p>
        )
      )}
    </div>
  );
}

function ReferencesEditor({
  value = [],
  modelId,
  operation,
  required,
  authenticated,
  tags,
  prompt,
  exampleTokens,
  routeNote,
  onInsertToken,
  onChange,
  filenames,
  rememberFile,
}: {
  value?: MediaReference[];
  modelId: string;
  operation: Operation;
  required: boolean;
  authenticated: boolean;
  tags: readonly ReferencePromptTag[];
  prompt?: string;
  exampleTokens: readonly string[];
  routeNote?: string | null;
  onInsertToken: (token: string) => void;
  onChange: (value: MediaReference[] | undefined) => void;
  filenames: Record<string, string>;
  rememberFile: (file: UploadedReference) => void;
}) {
  const caps = getGenerationDefinition(modelId, operation)!.capabilities.references;
  const latest = useRef(value);
  latest.current = value;
  function commit(next: MediaReference[]) {
    latest.current = next;
    onChange(next.length ? next : undefined);
  }
  function update(index: number, next: MediaReference) {
    commit(latest.current.map((reference, position) => (position === index ? next : reference)));
  }
  function move(index: number, direction: number) {
    const next = [...latest.current];
    [next[index], next[index + direction]] = [next[index + direction]!, next[index]!];
    commit(next);
  }
  const full = (type: MediaReference['type'], list = value) =>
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

  return (
    <div className={styles.wide}>
      <div className={styles.label}>
        <span>References</span>
        <span className={styles.labelMeta}>
          {required && <span className={styles.required}>required</span>}
          {limitsSummary && <span className={styles.meta}>{limitsSummary}</span>}
        </span>
      </div>
      <div className={styles.refToolbar}>
        {caps.types
          .filter((type) => type !== 'document')
          .filter((type) => !full(type))
          .map((type) => (
            <ReferenceUpload
              key={type}
              media={type}
              label="new reference"
              authenticated={authenticated}
              onAttach={(file) => {
                if (full(type, latest.current)) return false;
                rememberFile(file);
                commit([...latest.current, { type, asset: { assetKey: file.key } }]);
              }}
            />
          ))}
        {caps.types.map((type) => (
          <button
            type="button"
            className={styles.subtleAction}
            key={type}
            disabled={full(type)}
            onClick={() => commit([...latest.current, { type, asset: { url: '' } }])}
          >
            + Add {type} URL
          </button>
        ))}
      </div>
      {value.length === 0 && (
        <>
          <p className={styles.hint}>
            {authenticated
              ? `Drop, paste, upload private files, or add ordered HTTPS URLs.${promptTokenHint}`
              : `Add ordered HTTPS URLs, or sign in to upload private reference files.${promptTokenHint}`}
          </p>
          {routeNote && <p className={styles.hint}>{routeNote}</p>}
        </>
      )}
      {value.length > 0 && (
        <>
          <div className={`${styles.refList} og-private-content`} data-og-private="true">
            {value.map((reference, index) => {
              const tag = tags[index];
              const token = tag?.promptToken ?? null;
              const referenced = token ? promptContainsReferenceToken(prompt, token) : false;
              return (
                <div className={styles.refItem} key={index}>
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
                        onClick={() =>
                          commit(latest.current.filter((_, position) => position !== index))
                        }
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                  <AssetEditor
                    label={`Reference ${index + 1}`}
                    value={reference.asset}
                    media={reference.type}
                    authenticated={authenticated}
                    filenames={filenames}
                    rememberFile={rememberFile}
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

function StructuredEditor({
  field,
  value,
  onChange,
  onPending,
}: {
  field: PlaygroundField;
  value: unknown;
  onChange: (value: unknown) => void;
  onPending: (name: ArgumentName, pending: boolean) => void;
}) {
  const applied = value === undefined ? '' : JSON.stringify(value, null, 2);
  const [text, setText] = useState(applied);
  const [error, setError] = useState('');
  const dirty = text !== applied;
  const id = useId();
  useEffect(() => {
    setText(applied);
    setError('');
  }, [applied]);
  useEffect(() => {
    onPending(field.name, dirty);
    return () => onPending(field.name, false);
  }, [dirty, field.name, onPending]);
  return (
    <div className={`${styles.wide} ${styles.structured}`}>
      <label className={styles.field} htmlFor={id}>
        <span className={styles.label}>
          {labels[field.name]} <span className={styles.meta}>JSON</span>
        </span>
        <textarea
          id={id}
          className="og-private-content"
          data-og-private="true"
          value={text}
          rows={4}
          spellCheck={false}
          placeholder={JSON.stringify(examples[field.name], null, 2)}
          aria-describedby={`${id}-help`}
          aria-invalid={Boolean(error)}
          onChange={(event) => {
            setText(event.target.value);
            setError('');
          }}
        />
      </label>
      <p id={`${id}-help`} className={styles.hint}>
        {field.name === 'keyframes'
          ? `Frame limit: ${field.schema.maxItems}. Timed positions use seconds when supported.`
          : field.name === 'size'
            ? 'Pixels. Cannot be combined with resolution or aspect ratio.'
            : field.name === 'elements'
              ? 'Each element needs a stable ID and images or video (optional voice).'
              : 'Each shot has its own prompt and duration.'}
      </p>
      <div className={styles.actions}>
        <button
          type="button"
          disabled={!dirty}
          onClick={() => {
            try {
              const next = parseStructuredArgument(field.name, text);
              onChange(next);
              setError('');
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : 'Check this value.');
            }
          }}
        >
          Apply {labels[field.name].toLowerCase()}
        </button>
        <button
          type="button"
          disabled={!dirty}
          onClick={() => {
            setText(applied);
            setError('');
          }}
        >
          Discard edit
        </button>
        {value !== undefined && (
          <button
            type="button"
            onClick={() => {
              onChange(undefined);
              setText('');
              setError('');
            }}
          >
            Clear {labels[field.name].toLowerCase()}
          </button>
        )}
      </div>
      {dirty && (
        <p className={styles.hint}>Apply or discard this edit before quoting or generating.</p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** All model/operation arguments use the same parent-owned canonical input as JSON and submission. */
export function CanonicalControls({
  modelId,
  operation,
  route,
  value,
  authenticated,
  promptFooter,
  onChange,
  onValidityChange,
}: {
  modelId: string;
  operation: Operation;
  route?: Route;
  value: GenerationArguments;
  authenticated: boolean;
  promptFooter?: ReactNode;
  onChange: (value: GenerationArguments) => void;
  onValidityChange?: (valid: boolean) => void;
}) {
  const fields = useMemo(
    () => getPlaygroundFields(modelId, operation, route),
    [modelId, operation, route],
  );
  const prefix = useId();
  const definition = getGenerationDefinition(modelId, operation);
  const [pending, setPending] = useState<Partial<Record<ArgumentName, boolean>>>({});
  const [filenames, setFilenames] = useState<Record<string, string>>({});
  const latestInput = useRef(value);
  latestInput.current = value;
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const promptSelection = useRef<{ start: number; end: number } | null>(null);
  const lastLocalPrompt = useRef(value.prompt);
  if (value.prompt !== lastLocalPrompt.current) {
    lastLocalPrompt.current = value.prompt;
    promptSelection.current = null;
  }
  const rememberFile = ({ key, name }: UploadedReference) =>
    setFilenames((current) => ({ ...current, [key]: name }));
  const onPending = useMemo(
    () => (name: ArgumentName, dirty: boolean) =>
      setPending((current) => (current[name] === dirty ? current : { ...current, [name]: dirty })),
    [],
  );
  const valid = !Object.values(pending).some(Boolean);
  useEffect(() => {
    onValidityChange?.(valid);
  }, [valid, onValidityChange]);
  const allowed = new Set(fields.map((field) => field.name));
  const unsupported = Object.keys(value).filter((name) => !allowed.has(name as ArgumentName));
  const primaryFields = fields.filter((field) => !field.advanced);
  const advancedFields = fields.filter((field) => field.advanced);
  const activeAdvancedCount = advancedFields.filter(
    (field) => value[field.name] !== undefined,
  ).length;
  const hasAssetRef = (asset?: AssetRef) =>
    Boolean(asset && (asset.assetKey?.trim() || asset.url?.trim()));
  const tagContext = {
    route,
    hasFirstFrame: hasAssetRef(value.firstFrame),
    hasLastFrame: hasAssetRef(value.lastFrame),
    hasSourceVideo: hasAssetRef(value.sourceVideo),
  };
  const referenceTags = getReferencePromptTags(modelId, operation, value.references, tagContext);
  const promptRefTokens = referenceTags
    .map((entry) => entry.promptToken)
    .filter((token): token is string => Boolean(token));
  const exampleTokens = exampleReferencePromptTokens(modelId, operation, tagContext);
  const routeNote = getReferenceTagRouteNote(modelId, operation, value.references, tagContext);

  function set(name: ArgumentName, next: unknown) {
    const changed = { ...latestInput.current, [name]: next };
    if (next === undefined) delete changed[name];
    latestInput.current = changed;
    onChange(changed);
  }

  function insertReferenceToken(token: string) {
    const { text, caret } = insertPromptToken(
      latestInput.current.prompt,
      token,
      promptSelection.current,
    );
    if (
      definition?.promptMaximum !== null &&
      definition?.promptMaximum !== undefined &&
      text.length > definition.promptMaximum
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

  function renderField(field: PlaygroundField) {
    const { name } = field;
    const current = value[name];
    if (name === 'references')
      return (
        <ReferencesEditor
          key={name}
          modelId={modelId}
          operation={operation}
          required={field.required}
          value={value.references}
          authenticated={authenticated}
          tags={referenceTags}
          prompt={value.prompt}
          exampleTokens={exampleTokens}
          routeNote={routeNote}
          onInsertToken={insertReferenceToken}
          filenames={filenames}
          rememberFile={rememberFile}
          onChange={(next) => set(name, next)}
        />
      );
    if (assets.has(name))
      return (
        <div className={styles.wide} key={name}>
          <div className={styles.label}>
            <span>{labels[name]}</span>
            {field.required && <span className={styles.required}>required</span>}
          </div>
          <AssetEditor
            label={labels[name]}
            value={current as AssetRef | undefined}
            media={name === 'sourceVideo' ? 'video' : name === 'targetAudio' ? 'audio' : 'image'}
            authenticated={authenticated}
            filenames={filenames}
            rememberFile={rememberFile}
            onChange={(next) => set(name, next)}
          />
        </div>
      );
    if (structured.has(name))
      return (
        <StructuredEditor
          key={name}
          field={field}
          value={current}
          onChange={(next) => set(name, next)}
          onPending={onPending}
        />
      );
    const defaultLabel =
      field.schema.default !== undefined ? String(field.schema.default) : undefined;
    const placeholder = defaultLabel ? `Default (${defaultLabel})` : 'Default';
    const multiline = ['prompt', 'negativePrompt', 'systemPrompt'].includes(name);
    const numeric =
      field.schema.type === 'number' || field.schema.type === 'integer' || name === 'duration';
    const choices = field.choices;
    const missingChoice =
      current !== undefined && choices && !choices.includes(current as string | number | boolean);
    const id = `${prefix}-${name}`;
    return (
      <div className={multiline ? styles.wide : styles.field} key={name}>
        <label htmlFor={id} className={styles.label}>
          <span>{labels[name]}</span>
          {field.required ? (
            <span className={styles.required}>required</span>
          ) : defaultLabel ? (
            <span className={styles.meta}>Default: {defaultLabel}</span>
          ) : null}
        </label>
        {choices ? (
          <select
            id={id}
            aria-label={labels[name]}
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
            <option value="">{placeholder}</option>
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
                    : String(choice)}
              </option>
            ))}
          </select>
        ) : multiline ? (
          <textarea
            ref={name === 'prompt' ? promptRef : undefined}
            id={id}
            className="og-private-content"
            data-og-private="true"
            aria-label={labels[name]}
            required={field.required}
            rows={name === 'prompt' ? 4 : 3}
            value={(current as string) ?? ''}
            maxLength={
              typeof field.schema.maxLength === 'number' ? field.schema.maxLength : undefined
            }
            placeholder={name === 'prompt' ? 'Describe what you want to create…' : undefined}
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
        ) : (
          <input
            id={id}
            aria-label={labels[name]}
            required={field.required}
            type={numeric && current !== 'auto' ? 'number' : 'text'}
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
        {name === 'prompt' && promptFooter}
        {name === 'duration' && !choices && definition?.capabilities.duration?.auto && (
          <span className={styles.actions}>
            <button
              type="button"
              onClick={() => set(name, current === 'auto' ? undefined : 'auto')}
            >
              {current === 'auto' ? 'Use default' : 'Use automatic duration'}
            </button>
          </span>
        )}
        {name === 'audio' &&
          definition?.capabilities.audio &&
          definition.capabilities.audio !== 'switchable' && (
            <span className={styles.hint}>
              {definition.capabilities.audio === 'always-on'
                ? 'Always generates audio.'
                : definition.capabilities.audio === 'unsupported'
                  ? 'Unsupported by this model.'
                  : 'Audio control is unverified.'}
            </span>
          )}
        {name === 'count' && field.maximum !== undefined && (
          <span className={styles.hint}>
            Max {field.maximum} output{field.maximum === 1 ? '' : 's'} per request.
          </span>
        )}
      </div>
    );
  }

  return (
    <div className={styles.controls}>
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
    </div>
  );
}
