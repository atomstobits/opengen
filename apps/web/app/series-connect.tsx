'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { operationLabel } from '@media-router/contracts/route-helpers';
import type { Operation } from '@media-router/contracts';
import type { ModelConnectDocLink, ModelConnectGuide } from '@media-router/docs';
import { McpIcon, ModelIcon, ProviderIcon } from './brand-icons';
import { AgentPromptBox, resolveOriginPlaceholders } from './docs/agent-prompt-box';
import { CodeTabs } from './docs/code-tabs';
import { useEarlyTyping } from './early-typing';
import { trackClientEvent } from './edition-analytics';
import { buildLoginHref, useHeaderSession } from './header-session';
import { ModelSelect } from './price-controls';
import { PostCopySignupBanner } from './post-copy-signup-banner';
import { generationRequests } from '@media-router/docs/generation-request';
import { formatUsdMicros } from './route-pricing-comparison';
import { usePublicOrigin } from './public-origin';
import { quoteLabel, settingsLabel, type Estimate } from './series-estimates';
import { useSeriesDraft } from './series-draft';
import { useSeriesQuote } from './series-quote';
import { CopyButton, Icon } from './ui';
import styles from './series-connect.module.css';

export interface SeriesConnectVariantOption {
  id: string;
  name: string;
  operations: readonly Operation[];
}

export interface SeriesConnectSectionProps {
  variants: readonly SeriesConnectVariantOption[];
  guidesByKey: Record<string, ModelConnectGuide>;
  seriesGuideLinks: readonly ModelConnectDocLink[];
}

function GenerationRequests({
  guide,
  estimate,
  draft,
}: {
  guide: ModelConnectGuide;
  estimate?: Estimate;
  draft: ReturnType<typeof useSeriesDraft>;
}) {
  const origin = usePublicOrigin();
  const { seriesId } = useSeriesQuote();
  const headerSession = useHeaderSession();
  const signedIn = Boolean(
    headerSession?.session?.authenticated && !headerSession?.checkingAuthority,
  );
  const previewId = useId();
  const inputId = useId();
  const { request, prompt, limit, pending, edited, error } = draft;
  const [preview, setPreview] = useState<'prompt' | 'curl'>();
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  useEarlyTyping(editor, draft.change);
  // One ID per draft for both copy paths. Never bake an ID into cached HTML.
  const [key, setKey] = useState('');
  useEffect(() => {
    setKey(
      crypto.randomUUID?.() ??
        Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
          b.toString(16).padStart(2, '0'),
        ).join(''),
    );
  }, [request]);
  useEffect(() => {
    if (preview) panel.current?.scrollIntoView({ block: 'nearest' });
  }, [preview]);
  if (!request) return null;
  const disabled = !key || pending || !!error;
  const snippets = generationRequests(origin, { ...request, maxCostMicros: limit ?? 0 }, key);
  const choices = [
    {
      id: 'prompt',
      title: 'Generate with MCP',
      icon: <McpIcon size={21} />,
      copy: 'Copy MCP prompt',
      label: 'MCP prompt',
      description: 'Paste into an agent connected to OpenGen.',
    },
    {
      id: 'curl',
      title: 'Generate with the API',
      icon: <Icon name="code" size={21} />,
      copy: 'Copy cURL',
      label: 'API request',
      description: (
        <>
          Run in your terminal with <code>OPENGEN_API_KEY</code> set.
        </>
      ),
    },
  ] as const;
  return (
    <>
      {prompt !== undefined && (
        <div className={styles.sample}>
          <div className={styles.line}>
            <label htmlFor={inputId}>
              {guide.operation === 'text-to-speech' ? 'Speech text' : 'Prompt'}
            </label>
            <div className={styles.editorTools}>
              <span>{Array.from(prompt).length.toLocaleString('en-US')} characters</span>
              <button type="button" disabled={!edited} onClick={() => draft.change()}>
                Reset sample
              </button>
            </div>
          </div>
          <textarea
            className="og-private-content ph-no-capture"
            data-og-private="true"
            ref={editor}
            data-early-typing
            id={inputId}
            rows={3}
            value={prompt}
            aria-invalid={!!error}
            aria-describedby={inputId + '-help'}
            placeholder={
              guide.operation === 'text-to-speech'
                ? 'Enter the text to speak'
                : 'Describe what you want to generate'
            }
            onChange={(event) => draft.change(event.target.value)}
          />
          <div
            className={styles.editorNote}
            id={inputId + '-help'}
            role="status"
            data-error={!!error}
          >
            {error ??
              (pending
                ? 'Updating estimate…'
                : estimate
                  ? 'OpenGen updates both requests and recalculates the price as you edit.'
                  : 'Edits update both templates.')}
            {draft.canRetry && (
              <button type="button" onClick={draft.retry}>
                Retry estimate
              </button>
            )}
          </div>
        </div>
      )}
      {!estimate && (
        <p className={styles.notice}>
          <strong>Template</strong> ·{' '}
          {guide.requiresAssetUpload && (
            <>
              <a href="/docs/assets">Upload your media</a> and replace the asset placeholders.{' '}
            </>
          )}
          <a href="/docs/pricing-and-analytics">Estimate the cost</a> and replace the zero spending
          limit before submitting.
        </p>
      )}
      <div className={styles.choices}>
        {choices.map(({ id, title, icon, copy, label, description }) => (
          <div className={styles.choice} key={id}>
            <h3>
              {icon}
              {title}
            </h3>
            <p>{description}</p>
            <div className={styles.actions}>
              <CopyButton
                key={key}
                text={snippets[id]}
                disabled={disabled}
                className={styles.copy}
                label={copy}
                onCopyStart={() => setPreview(id)}
                onCopied={() => {
                  setCopiedSnippet(true);
                  trackClientEvent('series_cta_clicked', {
                    cta: id === 'prompt' ? 'copy_mcp_prompt' : 'copy_curl',
                    surface: 'connect_section',
                    series_id: seriesId ?? guide.modelId,
                    model_id: guide.modelId,
                    signed_in: signedIn,
                  });
                }}
              />
              <button
                type="button"
                className={styles.show}
                disabled={disabled}
                aria-expanded={preview === id}
                aria-controls={previewId}
                aria-label={(preview === id ? 'Hide ' : 'Preview ') + label}
                onClick={() => setPreview(preview === id ? undefined : id)}
              >
                {preview === id ? 'Hide preview' : 'Preview'}
              </button>
            </div>
          </div>
        ))}
      </div>
      <div id={previewId} hidden={!preview} ref={panel} className={styles.preview}>
        {preview && (
          <>
            <div className={styles.line}>
              <strong>{preview === 'prompt' ? 'MCP prompt' : 'API request'}</strong>
              <button
                type="button"
                aria-label="Close preview"
                onClick={() => setPreview(undefined)}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            {disabled ? (
              <p>{error ?? 'Updating preview…'}</p>
            ) : (
              <>
                <pre
                  className="og-private-content ph-no-capture"
                  data-og-private="true"
                  tabIndex={0}
                  aria-label={preview === 'prompt' ? 'MCP prompt' : 'API request'}
                >
                  <code>{snippets[preview]}</code>
                </pre>
                <p>
                  {guide.operation === 'world-session'
                    ? 'Reuse the same request ID for retries. Save the returned session ID and open playgroundUrl to start the live session, or call world_session_end to stop billing immediately.'
                    : 'Reuse the same request ID for retries. Save the returned job ID to check progress.'}
                </p>
              </>
            )}
          </>
        )}
      </div>
      <PostCopySignupBanner
        surface="series_connect"
        compact
        visible={copiedSnippet}
        onDismiss={() => setCopiedSnippet(false)}
      />
      <p className={styles.hint}>
        {limit && (
          <>
            Spending limit <strong>{formatUsdMicros(limit)}</strong> ·{' '}
          </>
        )}
        {guide.operation === 'world-session'
          ? 'Copying is free. Creating a world session reserves workspace credit until the session ends.'
          : 'Copying is free. Running a generation uses workspace credits.'}
      </p>
    </>
  );
}

function SetupRow({
  title,
  subtitle,
  icon,
  text,
  what,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  subtitle: string;
  icon: ReactNode;
  text: string;
  what: string;
  open: boolean;
  onOpenChange: (next: boolean) => void;
  children: ReactNode;
}) {
  const id = useId();
  const [copiedRow, setCopiedRow] = useState(false);
  return (
    <div className={styles.setupRow}>
      <div className={styles.setupBar}>
        <CopyButton
          key={text}
          text={text}
          label={'Copy ' + what}
          className={styles.setupCopy}
          onCopyStart={() => onOpenChange(true)}
          onCopied={() => setCopiedRow(true)}
          copiedLabel={'Copied ' + what}
          prefix={
            <>
              <span className={styles.setupIcon}>{icon}</span>
              <span className={styles.setupTitle}>
                <strong>{title}</strong>
                <small>{subtitle}</small>
              </span>
            </>
          }
        />
        <button
          type="button"
          className={styles.toggle}
          aria-label={(open ? 'Hide ' : 'Preview ') + title}
          aria-expanded={open}
          aria-controls={id}
          data-early-click
          onClick={() => onOpenChange(!open)}
        >
          <Icon name={open ? 'close' : 'plus'} size={20} />
        </button>
      </div>
      <div className={styles.setupBody} hidden={!open} id={id}>
        <PostCopySignupBanner
          surface="series_connect"
          compact
          visible={copiedRow}
          onDismiss={() => setCopiedRow(false)}
        />
        {children}
      </div>
    </div>
  );
}

function GuideLinks({
  guide,
  seriesLinks,
  open,
  onOpenChange,
}: {
  guide: ModelConnectGuide;
  seriesLinks: readonly ModelConnectDocLink[];
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  // Keep the current operation first and deduplicate series-wide guide links.
  const links = new Map([...guide.docLinks, ...seriesLinks].map((link) => [link.path, link]));
  const current = links.get(guide.guidePath);
  links.delete(guide.guidePath);
  const remaining = [...links.values()];
  const setupPaths = new Set([
    '/docs/quickstart',
    '/docs/clients',
    '/docs/mcp',
    '/docs/authentication',
  ]);
  const groups: {
    title: string;
    icon: ReactNode;
    items: Pick<ModelConnectDocLink, 'path' | 'label'>[];
  }[] = [
    {
      title: 'Guides & reference',
      icon: <Icon name="layers" />,
      items: [
        current ?? { label: operationLabel(guide.operation) + ' guide', path: guide.guidePath },
        ...remaining.filter((link) => link.kind === 'guide'),
        { label: 'JSON Schema', path: guide.schemaPath },
        { label: 'Model page in Markdown', path: guide.markdownPath },
      ],
    },
    {
      title: 'Get connected',
      icon: <Icon name="plug" />,
      items: remaining.filter((link) => setupPaths.has(link.path) || link.kind === 'api'),
    },
    {
      title: 'Manage requests',
      icon: <Icon name="activity" />,
      items: remaining.filter((link) => link.kind === 'doc' && !setupPaths.has(link.path)),
    },
  ];
  const id = useId();
  return (
    <nav
      className={styles.resources}
      aria-label="Model documentation"
      data-testid="series-guides-links"
    >
      <button
        type="button"
        className={styles.guideToggle}
        data-early-click
        aria-expanded={open}
        aria-controls={id}
        onClick={() => onOpenChange(!open)}
      >
        <Icon name="layers" size={19} />
        {open ? 'Hide guides' : 'Show guides'}
        <Icon name="chevron" size={17} />
      </button>
      <div hidden={!open} id={id}>
        <div className={styles.directory}>
          {groups
            .filter((g) => g.items.length)
            .map((g) => (
              <div key={g.title}>
                <h4>
                  {g.icon}
                  {g.title}
                </h4>
                {g.items.map((link) => (
                  <a key={link.path} href={link.path}>
                    {link.label}
                    <Icon name="arrow" size={15} />
                  </a>
                ))}
              </div>
            ))}
        </div>
      </div>
    </nav>
  );
}

export function SeriesConnectSection({
  variants,
  guidesByKey,
  seriesGuideLinks,
}: SeriesConnectSectionProps) {
  const { modelId, operation, choose, quote } = useSeriesQuote();
  const session = useHeaderSession();
  const showSignup = !session?.checkingAuthority && !session?.session?.authenticated;
  const apiKeyHref =
    session?.session && !session.session.oidcEnabled
      ? '/app/keys'
      : buildLoginHref({ returnTo: '/app/keys' });

  const variant = variants.find((item) => item.id === modelId);
  const selectedOperation =
    operation && variant?.operations.includes(operation)
      ? operation
      : (quote?.model.operation ?? variant?.operations[0]);
  const activeKey = modelId + '::' + selectedOperation;
  const [loadedGuides, setLoadedGuides] = useState<Record<string, ModelConnectGuide>>(
    () => guidesByKey,
  );
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    setLoadedGuides((prev) => ({ ...prev, ...guidesByKey }));
  }, [guidesByKey]);

  const activeGuide = loadedGuides[activeKey] ?? guidesByKey[activeKey];

  useEffect(() => {
    if (!variant || !selectedOperation || activeGuide) return;
    const controller = new AbortController();
    setFailedKey(null);
    const params = new URLSearchParams({
      modelId: variant.id,
      operation: selectedOperation,
    });
    void fetch(`/api/model-connect?${params.toString()}`, {
      signal: controller.signal,
      credentials: 'same-origin',
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Unable to load connect guide');
        const body = (await response.json()) as { data?: ModelConnectGuide };
        if (
          controller.signal.aborted ||
          !body.data ||
          body.data.modelId !== variant.id ||
          body.data.operation !== selectedOperation
        ) {
          if (!controller.signal.aborted) setFailedKey(activeKey);
          return;
        }
        setLoadedGuides((prev) => ({ ...prev, [activeKey]: body.data! }));
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailedKey(activeKey);
      });
    return () => controller.abort();
  }, [activeGuide, activeKey, retryToken, selectedOperation, variant]);

  const loadingGuide = Boolean(
    variant && selectedOperation && !activeGuide && failedKey !== activeKey,
  );
  const guideLoadFailed = Boolean(
    variant && selectedOperation && !activeGuide && failedKey === activeKey,
  );
  // Never attach a text-only price or payload to an edit, reference or different variant.
  const estimate =
    activeGuide &&
    quote?.model.id === activeGuide.modelId &&
    quote.model.operation === activeGuide.operation
      ? quote
      : undefined;
  const draft = useSeriesDraft(activeGuide, estimate);
  const origin = usePublicOrigin();
  const [codeLabel, setCodeLabel] = useState('cURL');
  const [agentSetupOpen, setAgentSetupOpen] = useState(false);
  const [codeTemplatesOpen, setCodeTemplatesOpen] = useState(false);
  const [guidesOpen, setGuidesOpen] = useState(false);
  if (!variant || !selectedOperation) return null;
  const displayedKey = activeGuide ? activeGuide.modelId + '::' + activeGuide.operation : activeKey;
  const selectedCode = activeGuide
    ? (activeGuide.codeTabs.find((item) => item.label === codeLabel) ?? activeGuide.codeTabs[0]!)
    : undefined;
  const unitRate =
    (estimate?.model.operation === 'text-to-audio' ||
      estimate?.model.operation === 'text-to-speech') &&
    estimate.model.unit === 'output-second';

  return (
    <section
      className={styles.section}
      id="connect"
      aria-labelledby="series-connect-heading"
      aria-busy={loadingGuide || undefined}
      data-testid="series-connect"
      data-model-id={activeGuide?.modelId}
      data-operation={activeGuide?.operation}
    >
      <div className={styles.line}>
        <h2 id="series-connect-heading">
          {activeGuide?.hasActiveRoutes ? 'Generate with ' : ''}MCP &amp; API
        </h2>
        {showSignup && activeGuide?.hasActiveRoutes && (
          <a
            href={apiKeyHref}
            className={styles.keyLink}
            rel={apiKeyHref.startsWith('/auth/login') ? 'nofollow' : undefined}
          >
            <Icon name="key" size={15} />
            Get free API key <Icon name="arrow" size={15} />
          </a>
        )}
      </div>
      <p className={styles.scope}>
        The variant and operation apply to both requests, agent setup and code templates.
      </p>
      <div className={styles.workspace}>
        <div className={styles.selection}>
          <div className={styles.variant}>
            <span>Exact variant</span>
            <ModelSelect
              model={variant}
              options={variants}
              label="Exact variant"
              listLabel="Model variants"
              disabled={variants.length === 1}
              onChange={(next) => choose(next.id, selectedOperation)}
            />
          </div>
          <label>
            <span>Operation</span>
            <span className={styles.field}>
              <select
                aria-label="Operation"
                value={selectedOperation}
                disabled={variant.operations.length === 1}
                onChange={(e) => choose(modelId, e.target.value as Operation)}
              >
                {variant.operations.map((op) => (
                  <option key={op} value={op}>
                    {operationLabel(op)}
                  </option>
                ))}
              </select>
              {variant.operations.length > 1 && <Icon name="chevron" size={16} />}
            </span>
          </label>
          {estimate && (
            <div className={styles.estimate}>
              <span>
                <ProviderIcon providerId={estimate.rate.provider} size={15} />
                {estimate.rate.label} ·{' '}
                {estimate.preset.characters && draft.edited
                  ? Array.from(draft.prompt ?? '').length.toLocaleString('en-US') + ' chars'
                  : unitRate && draft.edited
                    ? 'Published rate ' + quoteLabel(estimate) + '/s'
                    : settingsLabel(estimate.preset)}
              </span>
              <div>
                {unitRate && draft.edited && <span>Estimated total</span>}
                <b aria-live="polite">
                  {draft.cost != null
                    ? unitRate && !draft.edited
                      ? quoteLabel(estimate) + '/s'
                      : formatUsdMicros(draft.cost)
                    : draft.pending
                      ? '…'
                      : '—'}
                </b>
                <a href="#estimate">Edit estimate ↑</a>
              </div>
            </div>
          )}
        </div>

        {!activeGuide ? (
          guideLoadFailed ? (
            <p role="alert" className={styles.notice}>
              Unable to load connect templates for {variant.name} (
              {operationLabel(selectedOperation)}).{' '}
              <button type="button" onClick={() => setRetryToken((count) => count + 1)}>
                Retry
              </button>
            </p>
          ) : (
            <p role="status" className={styles.notice}>
              Loading MCP &amp; API templates for {variant.name} (
              {operationLabel(selectedOperation)})…
            </p>
          )
        ) : activeGuide.hasActiveRoutes ? (
          <GenerationRequests
            key={JSON.stringify([
              displayedKey,
              estimate?.rate.id,
              estimate?.preset.resolution,
              estimate?.preset.quality,
              estimate?.preset.duration,
              estimate?.preset.maxDurationSeconds,
              estimate?.preset.characters,
            ])}
            guide={activeGuide}
            estimate={estimate}
            draft={draft}
          />
        ) : (
          <p role="note" className={styles.notice}>
            No active provider serves this variant. Choose another variant to generate.
          </p>
        )}
      </div>
      {activeGuide && selectedCode && (
        <>
          <div className={styles.line}>
            <h3>Setup &amp; guides</h3>
            <div className={styles.identity}>
              <ModelIcon modelId={activeGuide.modelId} size={16} />
              <code>{activeGuide.modelId}</code>
              <CopyButton
                key={activeGuide.modelId}
                text={activeGuide.modelId}
                label="Copy model ID"
              />
            </div>
          </div>
          <div className={styles.generate}>
            <SetupRow
              title="Set up your agent"
              subtitle="Paste these instructions into your agent."
              icon={<McpIcon size={24} />}
              text={resolveOriginPlaceholders(activeGuide.agentPrompt, origin).trim()}
              what="instructions"
              open={agentSetupOpen}
              onOpenChange={setAgentSetupOpen}
            >
              <AgentPromptBox
                key={displayedKey}
                prompt={activeGuide.agentPrompt}
                markdownUrl={activeGuide.markdownPath}
                label={'Agent instructions for ' + activeGuide.modelId}
              />
            </SetupRow>
            {activeGuide.hasActiveRoutes && (
              <SetupRow
                title="Code templates"
                subtitle={activeGuide.codeTabs.map((t) => t.label).join(' · ')}
                icon={<Icon name="code" size={24} />}
                text={resolveOriginPlaceholders(selectedCode.code, origin)}
                what={selectedCode.label + ' template'}
                open={codeTemplatesOpen}
                onOpenChange={setCodeTemplatesOpen}
              >
                <p className={styles.hint}>
                  These templates use default inputs for{' '}
                  <ModelIcon modelId={activeGuide.modelId} size={15} inline />
                  {activeGuide.modelName}.{' '}
                  {activeGuide.requiresAssetUpload && (
                    <>
                      Upload <a href="/docs/assets">your own media</a> and replace{' '}
                      <code>REPLACE_WITH_OWNED_ASSET_KEY</code>.{' '}
                    </>
                  )}
                  <a href="/docs/pricing-and-analytics">Estimate your request</a>, set{' '}
                  <code>maxCostMicros</code> and save a unique{' '}
                  <a href="/docs/generations">Idempotency-Key</a> before submitting.
                </p>
                <CodeTabs
                  tabs={activeGuide.codeTabs}
                  onActiveLabelChange={setCodeLabel}
                  ariaLabel={
                    'Code examples for ' + activeGuide.modelId + ' ' + activeGuide.operation
                  }
                />
                <ol className={styles.steps}>
                  {activeGuide.steps.map((step) => (
                    <li key={step.number}>
                      <a href={step.docPath}>{step.title}</a>
                    </li>
                  ))}
                </ol>
              </SetupRow>
            )}
          </div>
          <GuideLinks
            guide={activeGuide}
            seriesLinks={seriesGuideLinks}
            open={guidesOpen}
            onOpenChange={setGuidesOpen}
          />
        </>
      )}
    </section>
  );
}
