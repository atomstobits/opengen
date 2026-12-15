'use client';

import { operationLabel } from '@media-router/contracts/route-helpers';
import type { Operation } from '@media-router/contracts';
import type { ModelConnectDocLink, ModelConnectGuide } from '@media-router/docs';
import { AgentPromptBox } from './docs/agent-prompt-box';
import { CodeTabs } from './docs/code-tabs';
import { buildLoginHref, useHeaderSession } from './header-session';
import { useSeriesQuote, EstimateRequests } from './series-quote';
import { CopyButton, Icon } from './ui';
import styles from './series-connect.module.css';

export interface SeriesConnectVariantOption {
  modelId: string;
  modelName: string;
  operations: readonly Operation[];
}

export interface SeriesConnectSectionProps {
  seriesId: string;
  variants: readonly SeriesConnectVariantOption[];
  guidesByKey: Record<string, ModelConnectGuide>;
  seriesGuideLinks: readonly ModelConnectDocLink[];
}

function modelConnectKey(modelId: string, operation: Operation): string {
  return `${modelId}::${operation}`;
}

export function SeriesConnectSection({
  seriesId,
  variants,
  guidesByKey,
  seriesGuideLinks,
}: SeriesConnectSectionProps) {
  const {
    modelId: selectedModelId,
    operation: selectedOperation,
    choose,
    quote,
  } = useSeriesQuote();
  const headerSession = useHeaderSession();
  const checkingAuthority = Boolean(headerSession?.checkingAuthority);
  const signedIn = Boolean(headerSession?.session?.authenticated && !checkingAuthority);
  const showSignupIngress = !signedIn && !checkingAuthority;
  const oidcDisabled = Boolean(headerSession?.session && !headerSession.session.oidcEnabled);
  const apiKeyHref = oidcDisabled ? '/app/keys' : buildLoginHref({ returnTo: '/app/keys' });

  const activeVariant = variants.find((item) => item.modelId === selectedModelId) ?? variants[0];
  if (!activeVariant) return null;

  const activeOperation =
    selectedOperation && activeVariant.operations.includes(selectedOperation)
      ? selectedOperation
      : (quote?.model.operation ?? activeVariant.operations[0]!);

  const activeKey = modelConnectKey(activeVariant.modelId, activeOperation);
  const activeGuide = guidesByKey[activeKey] ?? Object.values(guidesByKey)[0];
  if (!activeGuide) return null;

  const seenPaths = new Set(activeGuide.docLinks.map((item) => item.path));
  const extraGuideLinks = seriesGuideLinks.filter((link) => {
    if (seenPaths.has(link.path)) return false;
    seenPaths.add(link.path);
    return true;
  });
  const activeGuideLinks = activeGuide.docLinks.filter((link) => link.kind === 'guide');
  const otherDocLinks = activeGuide.docLinks.filter((link) => link.kind !== 'guide');
  const mergedDocLinks: ModelConnectDocLink[] = [
    ...activeGuideLinks,
    ...extraGuideLinks,
    ...otherDocLinks,
  ];

  return (
    <section
      className={styles.section}
      id="connect"
      aria-labelledby="series-connect-heading"
      data-testid="series-connect"
      data-model-id={activeGuide.modelId}
      data-operation={activeGuide.operation}
    >
      <div className={styles.header}>
        <div className={styles.headingBlock}>
          <span className="eyebrow">MCP &amp; API</span>
          <h2 id="series-connect-heading" className={styles.title}>
            Connect to {activeGuide.modelName}
          </h2>
          <div className={styles.metaRow}>
            <code className={styles.modelCode}>{activeGuide.modelId}</code>
            <CopyButton
              key={activeGuide.modelId}
              text={activeGuide.modelId}
              label="Copy model ID"
            />
          </div>
        </div>
        <div className={styles.headerLinks}>
          {showSignupIngress && (
            <>
              <a
                href={apiKeyHref}
                className={styles.apiKeyLink}
                rel={apiKeyHref.startsWith('/auth/login') ? 'nofollow' : undefined}
              >
                <Icon name="key" size={13} />
                <span>Get free API key →</span>
              </a>
              <span className={styles.headerDivider} aria-hidden="true" />
            </>
          )}
          <a href={activeGuide.guidePath} className={styles.headerLink}>
            {operationLabel(activeGuide.operation)} guide ↗
          </a>
          <a href="/docs" className={styles.headerLink}>
            All docs ↗
          </a>
          <a href={activeGuide.markdownPath} className={styles.headerLink}>
            View .md ↗
          </a>
        </div>
      </div>

      <p className={styles.intro}>
        Paste the agent prompt below into your coding agent or follow the canonical OpenGen HTTP,
        MCP, and CLI workflow for <code>{activeGuide.modelId}</code>. Every endpoint, tool call, and
        safety rule matches the{' '}
        <a href={activeGuide.guidePath}>{operationLabel(activeGuide.operation)} guide</a>,{' '}
        <a href="/docs/quickstart">Quickstart</a>, and{' '}
        <a href="/docs/mcp">MCP &amp; CLI reference</a>.
      </p>

      {(variants.length > 1 || activeVariant.operations.length > 1) && (
        <div className={styles.controls}>
          {variants.length > 1 && (
            <label className={styles.controlGroup}>
              <span className={styles.controlLabel}>Exact variant</span>
              <select
                className={styles.selectorPill}
                value={selectedModelId}
                onChange={(e) => choose(e.target.value, activeOperation)}
              >
                {variants.map((v) => (
                  <option key={v.modelId} value={v.modelId}>
                    {v.modelName}
                  </option>
                ))}
              </select>
            </label>
          )}
          {activeVariant.operations.length > 1 && (
            <div className={styles.controlGroup}>
              <span className={styles.controlLabel}>Operation</span>
              <div
                className={styles.pillRow}
                role="group"
                aria-label="Select operation for connection instructions"
              >
                {activeVariant.operations.map((op) => {
                  const active = op === activeOperation;
                  return (
                    <button
                      key={op}
                      type="button"
                      aria-pressed={active}
                      className={`${styles.selectorPill} ${active ? styles.selectorPillActive : ''}`}
                      onClick={() => choose(activeVariant.modelId, op)}
                    >
                      <span>{operationLabel(op)}</span>
                      <span className={styles.selectorCode}>{op}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {!activeGuide.hasActiveRoutes && (
        <div className={styles.noRouteNotice} role="note">
          <strong>Catalog route status:</strong> <code>{activeGuide.modelId}</code> currently has{' '}
          <code>0</code> active serving provider routes registered in this catalog. Inspect{' '}
          <code>GET {activeGuide.apiDetailPath}</code> or select another variant in series{' '}
          <code>{seriesId}</code> above before submitting live traffic.
        </div>
      )}

      <EstimateRequests operation={activeOperation} />
      <div className={styles.promptWrap}>
        <AgentPromptBox
          key={activeKey}
          prompt={activeGuide.agentPrompt}
          markdownUrl={activeGuide.markdownPath}
          label={`Agent instructions for ${activeGuide.modelId}`}
        />
      </div>

      <ol className={styles.stepsGrid} aria-label={`Steps to connect to ${activeGuide.modelName}`}>
        {activeGuide.steps.map((step) => (
          <li key={step.number} className={styles.stepCard}>
            <div className={styles.stepTop}>
              <div className={styles.stepHeader}>
                <span className={styles.stepNumber}>{String(step.number).padStart(2, '0')}</span>
                <h3 className={styles.stepTitle}>{step.title}</h3>
              </div>
              <p className={styles.stepSummary}>{step.summary}</p>
            </div>
            <div className={styles.stepMeta}>
              <div className={styles.stepBadges}>
                <code className={styles.stepEndpoint}>{step.endpoint}</code>
                {step.mcpTool && <code className={styles.stepMcp}>MCP: {step.mcpTool}</code>}
              </div>
              <a href={step.docPath} className={styles.stepDocLink}>
                {step.docLabel} →
              </a>
            </div>
          </li>
        ))}
      </ol>

      <div className={styles.codeSection}>
        <div className={styles.codeHeadingRow}>
          <h3 className={styles.subTitle}>
            Copy-paste examples ({activeGuide.modelId} · {activeGuide.operation})
          </h3>
          <a href={activeGuide.schemaPath} className={styles.schemaLink}>
            Inspect live JSON Schema ↗
          </a>
        </div>
        <p className={styles.templateNotice}>
          Template only:{' '}
          {activeGuide.requiresAssetUpload ? (
            <>
              upload private input media via <a href="/docs/assets">POST /v1/assets</a> and replace{' '}
              <code>REPLACE_WITH_OWNED_ASSET_KEY</code>,{' '}
            </>
          ) : null}
          check <a href="/docs/pricing-and-analytics">POST /v1/pricing/estimate</a> to set an
          explicit <code>maxCostMicros</code> cap, and persist a unique{' '}
          <a href="/docs/generations">Idempotency-Key</a> before submitting.
        </p>
        <CodeTabs
          tabs={activeGuide.codeTabs}
          ariaLabel={`Code examples for ${activeGuide.modelId} ${activeGuide.operation}`}
        />
      </div>

      <section
        className={styles.docsPanel}
        aria-labelledby="series-docs-heading"
        data-testid="series-guides-links"
      >
        <div className={styles.docsPanelHeader}>
          <div>
            <span className="eyebrow">DOCUMENTATION &amp; WORKFLOW GUIDES</span>
            <h3 id="series-docs-heading" className={styles.subTitle}>
              Read the full OpenGen docs for this model
            </h3>
          </div>
          <a href={activeGuide.markdownPath} className={styles.headerLink}>
            View as Markdown (.md) ↗
          </a>
        </div>
        <nav className={styles.linkList} aria-label="Matching operation and platform guides">
          {mergedDocLinks.map((link) => (
            <a key={link.path} href={link.path} className={styles.linkPill}>
              <span>{link.label}</span>
              {link.operation ? (
                <span className={styles.opTag}>{link.operation}</span>
              ) : (
                <span aria-hidden="true">→</span>
              )}
            </a>
          ))}
        </nav>
      </section>
    </section>
  );
}
