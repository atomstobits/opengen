'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { operationLabel } from '@media-router/contracts/route-helpers';
import type { Operation } from '@media-router/contracts';
import type { ModelConnectDocLink, ModelConnectGuide } from '@media-router/docs';
import { McpIcon, ModelIcon, ProviderIcon } from './brand-icons';
import { AgentPromptBox } from './docs/agent-prompt-box';
import { CodeTabs } from './docs/code-tabs';
import { buildLoginHref, useHeaderSession } from './header-session';
import { ModelSelect } from './price-controls';
import { generationRequests } from '@media-router/docs/generation-request';
import { formatUsdMicros } from './route-pricing-comparison';
import { usePublicOrigin } from './public-origin';
import {
  generationLimit,
  quoteLabel,
  requestFor,
  settingsLabel,
  type Estimate,
} from './series-estimates';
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
  limit,
}: {
  guide: ModelConnectGuide;
  estimate?: Estimate;
  limit: number | null;
}) {
  const origin = usePublicOrigin();
  const previewId = useId();
  const [preview, setPreview] = useState<'prompt' | 'curl'>();
  const panel = useRef<HTMLDivElement>(null);
  // One ID per draft for both copy paths. Never bake an ID into cached HTML.
  const [key, setKey] = useState('');
  useEffect(() => {
    setKey(
      crypto.randomUUID?.() ??
        Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
          b.toString(16).padStart(2, '0'),
        ).join(''),
    );
  }, []);
  useEffect(() => {
    if (preview) panel.current?.scrollIntoView({ block: 'nearest' });
  }, [preview]);
  const request = estimate ? requestFor(estimate) : guide.sampleRequest;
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
      {estimate && limit ? (
        <div className={styles.sample}>
          <span>Sample prompt</span>
          <p>{request.input.prompt}</p>
        </div>
      ) : (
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
                text={snippets[id]}
                disabled={!key}
                className={styles.copy}
                label={copy}
                onCopyStart={() => setPreview(id)}
              />
              <button
                type="button"
                className={styles.show}
                disabled={!key}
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
            <pre tabIndex={0} aria-label={preview === 'prompt' ? 'MCP prompt' : 'API request'}>
              <code>{snippets[preview]}</code>
            </pre>
            <p>
              Reuse the same request ID for retries. Save the returned job ID to check progress.
            </p>
          </>
        )}
      </div>
      <p className={styles.hint}>
        {limit && (
          <>
            Spending limit <strong>{formatUsdMicros(limit)}</strong> ·{' '}
          </>
        )}
        Copying is free. Running a generation uses workspace credits.
      </p>
    </>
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
  if (!variant) return null;
  const selectedOperation =
    operation && variant.operations.includes(operation)
      ? operation
      : (quote?.model.operation ?? variant.operations[0]);
  const activeKey = modelId + '::' + selectedOperation;
  const activeGuide = guidesByKey[activeKey];
  if (!activeGuide) return null;
  // Never attach a text-only price or payload to an edit, reference or different variant.
  const estimate =
    quote?.model.id === modelId && quote.model.operation === selectedOperation ? quote : undefined;
  const limit = estimate ? generationLimit(estimate) : null;
  const links = new Map(
    [...activeGuide.docLinks, ...seriesGuideLinks].map((link) => [link.path, link]),
  );

  return (
    <section
      className={styles.section}
      id="connect"
      aria-labelledby="series-connect-heading"
      data-testid="series-connect"
      data-model-id={modelId}
      data-operation={selectedOperation}
    >
      <div className={styles.line}>
        <h2 id="series-connect-heading">
          {activeGuide.hasActiveRoutes ? 'Generate with ' : ''}MCP &amp; API
        </h2>
        {showSignup && activeGuide.hasActiveRoutes && (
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
                {estimate.rate.label} · {settingsLabel(estimate.preset)}
              </span>
              <div>
                <b>
                  {quoteLabel(estimate)}
                  {estimate.model.operation === 'text-to-speech' &&
                  estimate.model.unit === 'output-second'
                    ? '/s'
                    : ''}
                </b>
                <a href="#estimate">Edit estimate ↑</a>
              </div>
            </div>
          )}
        </div>

        {activeGuide.hasActiveRoutes ? (
          <GenerationRequests
            key={JSON.stringify([
              activeKey,
              estimate?.rate.id,
              estimate?.preset.resolution,
              estimate?.preset.quality,
              estimate?.preset.duration,
              estimate?.preset.characters,
            ])}
            guide={activeGuide}
            estimate={estimate}
            limit={limit}
          />
        ) : (
          <p role="note" className={styles.notice}>
            No active provider serves this variant. Choose another variant to generate.
          </p>
        )}
      </div>
      <div className={styles.line}>
        <h3>Setup &amp; guides</h3>
        <div className={styles.identity}>
          <ModelIcon modelId={modelId} size={16} />
          <code>{modelId}</code>
          <CopyButton key={modelId} text={modelId} label="Copy model ID" />
        </div>
      </div>
      <div className={styles.generate}>
        <details>
          <summary>
            <McpIcon size={18} />
            <strong>Set up your agent</strong>
            <span>Agent instructions</span>
            <Icon name="plus" size={17} />
          </summary>
          <AgentPromptBox
            key={activeKey}
            prompt={activeGuide.agentPrompt}
            markdownUrl={activeGuide.markdownPath}
            label={'Agent instructions for ' + modelId}
          />
        </details>
        {activeGuide.hasActiveRoutes && (
          <details>
            <summary>
              <Icon name="code" size={18} />
              <strong>Code templates</strong>
              <span>{activeGuide.codeTabs.map((t) => t.label).join(' · ')}</span>
              <Icon name="plus" size={17} />
            </summary>
            <p className={styles.hint}>
              These templates use default inputs for{' '}
              <ModelIcon modelId={modelId} size={15} inline />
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
              ariaLabel={'Code examples for ' + modelId + ' ' + selectedOperation}
            />
            <ol className={styles.steps}>
              {activeGuide.steps.map((step) => (
                <li key={step.number}>
                  <a href={step.docPath}>{step.title}</a>
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>
      <nav
        className={styles.resources}
        aria-label="Model documentation"
        data-testid="series-guides-links"
      >
        <a href={activeGuide.guidePath}>{operationLabel(activeGuide.operation)} guide ↗</a>
        <a href={activeGuide.schemaPath}>JSON Schema ↗</a>
        <a href={activeGuide.markdownPath}>View as Markdown (.md) ↗</a>
        <details>
          <summary>
            More guides <Icon name="plus" size={16} />
          </summary>
          <div>
            {[...links.values()]
              .filter((link) => link.path !== activeGuide.guidePath)
              .map((link) => (
                <a key={link.path} href={link.path}>
                  {link.label}
                </a>
              ))}
          </div>
        </details>
      </nav>
    </section>
  );
}
