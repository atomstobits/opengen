'use client';

import { useId, useState } from 'react';
import { operationLabel } from '@media-router/contracts/route-helpers';
import type { Operation } from '@media-router/contracts';
import type { ModelConnectDocLink, ModelConnectGuide } from '@media-router/docs';
import { McpIcon, ProviderIcon } from './brand-icons';
import { AgentPromptBox } from './docs/agent-prompt-box';
import { CodeTabs } from './docs/code-tabs';
import { buildLoginHref, useHeaderSession } from './header-session';
import { modelLookup, priceRequest } from './price-request';
import { usePublicOrigin } from './public-origin';
import { quoteLabel, requestFor, settingsLabel, type Estimate } from './series-estimates';
import { useSeriesQuote } from './series-quote';
import { CopyButton, Icon } from './ui';
import styles from './series-connect.module.css';

export interface SeriesConnectVariantOption {
  modelId: string;
  modelName: string;
  operations: readonly Operation[];
}

export interface SeriesConnectSectionProps {
  variants: readonly SeriesConnectVariantOption[];
  guidesByKey: Record<string, ModelConnectGuide>;
  seriesGuideLinks: readonly ModelConnectDocLink[];
}

const methods = ['MCP prompt', 'API request'] as const;

function ReadOnlyRequests({ guide, estimate }: { guide: ModelConnectGuide; estimate?: Estimate }) {
  const origin = usePublicOrigin();
  const previewId = useId();
  const [preview, setPreview] = useState<(typeof methods)[number]>();
  const payload = estimate && JSON.stringify(requestFor(estimate), null, 2);
  const snippet = (method: (typeof methods)[number]) =>
    payload
      ? priceRequest(origin, payload, method)
      : modelLookup(origin, guide.modelId, guide.operation, method);

  return (
    <div>
      <div className={styles.line}>
        <h3>{estimate ? 'Check the price' : 'Check model requirements'}</h3>
        <span className={styles.free}>Free · No API key needed</span>
      </div>
      {!estimate && (
        <p className={styles.hint}>
          {guide.requiresAssetUpload
            ? 'This operation needs input media. Check the required inputs and published rates before uploading a file.'
            : 'Inspect the supported inputs and published rates for this operation.'}
        </p>
      )}
      <div className={styles.choices}>
        {methods.map((method) => {
          const agent = method === 'MCP prompt';
          const text = snippet(method);
          return (
            <div className={styles.choice} key={method}>
              <h4>
                {agent ? <McpIcon size={21} /> : <Icon name="code" size={21} />}
                {agent ? 'MCP · Use an agent' : 'API · Use cURL'}
              </h4>
              <p>
                {agent
                  ? 'Paste the prompt into your MCP client.'
                  : 'Run the request in your terminal.'}
              </p>
              <div className={styles.actions}>
                <CopyButton
                  key={text}
                  text={text}
                  className={styles.copy}
                  label={agent ? 'Copy MCP prompt' : 'Copy cURL'}
                />
                <button
                  type="button"
                  aria-expanded={preview === method}
                  aria-controls={previewId}
                  aria-label={(preview === method ? 'Hide ' : 'Preview ') + method}
                  onClick={() => setPreview(preview === method ? undefined : method)}
                >
                  {preview === method ? 'Hide' : 'Preview'} <Icon name="chevron" size={15} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <div id={previewId} hidden={!preview} className={styles.preview}>
        {preview && (
          <pre tabIndex={0} aria-label={preview}>
            <code>{snippet(preview)}</code>
          </pre>
        )}
      </div>
    </div>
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

  const variant = variants.find((item) => item.modelId === modelId);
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
        <h2 id="series-connect-heading">MCP &amp; API</h2>
        <div className={styles.identity}>
          <code>{modelId}</code>
          <CopyButton key={modelId} text={modelId} label="Copy model ID" />
        </div>
      </div>
      <div className={styles.selection}>
        <label>
          <span>Exact variant</span>
          <span className={styles.field}>
            <ProviderIcon providerId={modelId.split('/')[0]!} size={18} />
            <select
              aria-label="Exact variant"
              value={modelId}
              disabled={variants.length === 1}
              onChange={(e) => choose(e.target.value, selectedOperation)}
            >
              {variants.map((v) => (
                <option key={v.modelId} value={v.modelId}>
                  {v.modelName}
                </option>
              ))}
            </select>
            {variants.length > 1 && <Icon name="chevron" size={16} />}
          </span>
        </label>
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
              <b>{quoteLabel(estimate)}</b>
              <a href="#estimate">Edit estimate ↑</a>
            </div>
          </div>
        )}
      </div>

      {!activeGuide.hasActiveRoutes && (
        <p role="note" className={styles.notice}>
          No active provider serves this variant. You can still inspect its model details.
        </p>
      )}
      <ReadOnlyRequests key={activeKey} guide={activeGuide} estimate={estimate} />

      <div className={styles.generate}>
        {activeGuide.hasActiveRoutes && (
          <>
            <div className={styles.line}>
              <h3>Start generating</h3>
              {showSignup && (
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
            <p className={styles.hint}>
              Review your inputs and set a spending limit before generating.
            </p>
          </>
        )}
        <details>
          <summary>
            <McpIcon size={18} />
            <strong>Set up your agent</strong>
            <span>MCP instructions</span>
            <Icon name="chevron" size={16} />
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
              <strong>Integration templates</strong>
              <span>{activeGuide.codeTabs.map((t) => t.label).join(' · ')}</span>
              <Icon name="chevron" size={16} />
            </summary>
            <p className={styles.hint}>
              Templates use sample inputs for {activeGuide.modelName}.{' '}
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
            More guides <Icon name="chevron" size={15} />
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
