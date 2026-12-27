import { Fragment, type ReactNode } from 'react';
import {
  PRICE_NOTE,
  getSupportedModelsForOperation,
  type DocBlock,
  type DocCalloutKind,
  type DocPage,
} from '@media-router/docs';
import { ModelIcon } from '../brand-icons';
import { ExampleVideo } from './clients/example-video';
import { CodeSample } from './code-sample';
import { CodeTabs } from './code-tabs';
import styles from './markdown-article.module.css';

const CALLOUT_LABELS: Record<DocCalloutKind, string> = {
  note: 'NOTE',
  important: 'IMPORTANT',
  warning: 'WARNING',
  tip: 'TIP',
};

const CALLOUT_CLASSES: Record<DocCalloutKind, string> = {
  note: styles.calloutNote!,
  important: styles.calloutImportant!,
  warning: styles.calloutWarning!,
  tip: styles.calloutTip!,
};

function resolveOrigin(text: string, origin: string): string {
  return text.replaceAll('{{ORIGIN}}', origin.replace(/\/$/, ''));
}

// POST-only MCP and auth-gated private REST endpoints return HTTP 405/401 on browser/crawler GET,
// so keep them rendered as inline labels (for example <code>/mcp</code>) instead of broken links.
const NON_BROWSABLE_ENDPOINT_PREFIXES = [
  '/mcp',
  '/v1/keys',
  '/v1/assets',
  '/v1/analytics',
  '/v1/generations',
  '/v1/balance',
  '/v1/billing',
  '/v1/webhooks',
  '/v1/doctor',
  '/v1/quotes',
] as const;

export function isNonBrowsableEndpointHref(href: string): boolean {
  const pathname = href.split(/[?#]/, 1)[0]?.replace(/\/+$/, '') ?? '';
  return NON_BROWSABLE_ENDPOINT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function sanitizeHref(rawHref: string, origin: string): { href: string; external: boolean } | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('#') || (trimmed.startsWith('/') && !trimmed.startsWith('//'))) {
    return { href: trimmed, external: false };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const site = new URL(origin);
    if (parsed.origin === site.origin) {
      return {
        href: `${parsed.pathname}${parsed.search}${parsed.hash}` || '/',
        external: false,
      };
    }
    return { href: parsed.href, external: true };
  } catch {
    return null;
  }
}

function renderEmphasisAndCode(text: string, keyPrefix: string): ReactNode[] {
  const pattern = /(`[^`]+`|\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*?\*)/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let partIndex = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(
        <Fragment key={`${keyPrefix}-t-${partIndex++}`}>
          {text.slice(lastIndex, match.index)}
        </Fragment>,
      );
    }
    const token = match[0]!;
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(<code key={`${keyPrefix}-c-${partIndex++}`}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${partIndex++}`}>
          {renderEmphasisAndCode(token.slice(2, -2), `${keyPrefix}-b-${partIndex}`)}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={`${keyPrefix}-i-${partIndex++}`}>{token.slice(1, -1)}</em>);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(<Fragment key={`${keyPrefix}-e-${partIndex++}`}>{text.slice(lastIndex)}</Fragment>);
  }
  return nodes;
}

/**
 * Pure-React inline Markdown renderer (zero dangerouslySetInnerHTML).
 * Supports inline `code`, **strong**, *em*, and safe http(s)/relative [links](url).
 */
export function renderInlineMarkdown(rawText: string, origin: string): ReactNode {
  const text = resolveOrigin(rawText, origin);
  const tokenPattern = /(`[^`]+`|\[([^\]]+)\]\(([^)\s]+)\))/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = tokenPattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(...renderEmphasisAndCode(text.slice(lastIndex, match.index), `seg-${index++}`));
    }
    const token = match[0]!;
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(<code key={`code-${index++}`}>{token.slice(1, -1)}</code>);
    } else {
      const label = match[2] ?? '';
      const rawHref = match[3] ?? '';
      const safe = sanitizeHref(rawHref, origin);
      const children = renderEmphasisAndCode(label, `lnk-${index}`);
      if (safe && (safe.external || !isNonBrowsableEndpointHref(safe.href))) {
        nodes.push(
          safe.external ? (
            <a key={`a-${index++}`} href={safe.href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ) : (
            <a
              key={`a-${index++}`}
              href={safe.href}
              rel={safe.href.startsWith('/auth/') ? 'nofollow' : undefined}
            >
              {children}
            </a>
          ),
        );
      } else {
        nodes.push(<Fragment key={`txt-${index++}`}>{children}</Fragment>);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(...renderEmphasisAndCode(text.slice(lastIndex), `tail-${index++}`));
  }

  return nodes;
}

function languageTitle(language: string): string {
  const normalized = language.trim().toLowerCase();
  const labels: Record<string, string> = {
    bash: 'Shell',
    sh: 'Shell',
    shell: 'Shell',
    zsh: 'Shell',
    json: 'JSON',
    ts: 'TypeScript',
    typescript: 'TypeScript',
    tsx: 'TypeScript',
    js: 'JavaScript',
    javascript: 'JavaScript',
    py: 'Python',
    python: 'Python',
    yaml: 'YAML',
    yml: 'YAML',
    toml: 'TOML',
    http: 'HTTP',
    sql: 'SQL',
    text: 'Example',
  };
  return labels[normalized] ?? (normalized ? normalized.toUpperCase() : 'Code example');
}

function renderBlock(block: DocBlock, index: number, origin: string): ReactNode {
  switch (block.type) {
    case 'heading':
      return block.level === 2 ? (
        <h2 key={`h2-${index}-${block.id}`} id={block.id}>
          {renderInlineMarkdown(block.text, origin)}
        </h2>
      ) : (
        <h3 key={`h3-${index}-${block.id}`} id={block.id}>
          {renderInlineMarkdown(block.text, origin)}
        </h3>
      );

    case 'paragraph':
      return <p key={`p-${index}`}>{renderInlineMarkdown(block.text, origin)}</p>;

    case 'list': {
      const ListTag = block.ordered ? 'ol' : 'ul';
      return (
        <ListTag key={`list-${index}`}>
          {block.items.map((item, itemIdx) => (
            <li key={`li-${index}-${itemIdx}`}>{renderInlineMarkdown(item, origin)}</li>
          ))}
        </ListTag>
      );
    }

    case 'table':
      return (
        <div
          key={`table-${index}`}
          className="docs-table-wrap"
          tabIndex={0}
          role="region"
          aria-label={block.headers[0] ? `${block.headers[0]} reference table` : 'Reference table'}
        >
          <table className="docs-table">
            <thead>
              <tr>
                {block.headers.map((header, cellIdx) => (
                  <th key={`th-${index}-${cellIdx}`} scope="col">
                    {renderInlineMarkdown(header, origin)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIdx) => (
                <tr key={`tr-${index}-${rowIdx}`}>
                  {row.map((cell, cellIdx) => (
                    <td key={`td-${index}-${rowIdx}-${cellIdx}`}>
                      {renderInlineMarkdown(cell, origin)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );

    case 'callout': {
      const paragraphs = block.text.split(/\n{2,}/).filter((part) => part.trim().length > 0);
      return (
        <aside
          key={`callout-${index}`}
          className={`docs-callout ${styles.callout} ${CALLOUT_CLASSES[block.kind] ?? styles.calloutNote}`}
          data-callout={block.kind}
        >
          <span className={styles.calloutLabel}>
            {block.title ?? CALLOUT_LABELS[block.kind] ?? 'NOTE'}
          </span>
          {paragraphs.map((paragraph, pIdx) => (
            <p key={`cp-${index}-${pIdx}`}>{renderInlineMarkdown(paragraph, origin)}</p>
          ))}
        </aside>
      );
    }

    case 'code':
      return (
        <CodeSample
          key={`code-${index}`}
          title={block.title ?? languageTitle(block.language)}
          code={resolveOrigin(block.code, origin)}
        />
      );

    case 'code-tabs':
      return (
        <CodeTabs
          key={`tabs-${index}`}
          tabs={block.tabs.map((tab) => ({
            ...tab,
            code: resolveOrigin(tab.code, origin),
          }))}
        />
      );

    case 'video':
      return (
        <figure key={`video-${index}`} className={styles.video}>
          <ExampleVideo src={block.src} poster={block.poster} alt={block.alt} />
          {block.caption && <figcaption>{renderInlineMarkdown(block.caption, origin)}</figcaption>}
        </figure>
      );
  }
}

export function MarkdownArticle({ page, origin }: { page: DocPage; origin: string }) {
  const supportedOperation = page.frontmatter.supportedOperation;
  const supportedModels = supportedOperation
    ? getSupportedModelsForOperation(supportedOperation)
    : [];

  return (
    <article className={`docs-body ${styles.article}`} aria-label={page.frontmatter.h1}>
      {page.blocks.map((block, index) => renderBlock(block, index, origin))}

      {supportedOperation && supportedModels.length > 0 && (
        <section
          id="supported-models"
          className={styles.supportedSection}
          aria-labelledby="supported-models-heading"
          data-testid="supported-models-section"
        >
          <h2 id="supported-models-heading">Supported Models</h2>
          <p>
            Live catalog inventory for <code>{supportedOperation}</code> ({supportedModels.length}{' '}
            documented {supportedModels.length === 1 ? 'variant' : 'variants'}). Click any model to
            compare exact regional routes, privacy disclosures, and source-linked tariffs, or
            inspect its canonical schema directly via the single-call model endpoint.{' '}
            {PRICE_NOTE.replaceAll('`', '')}
          </p>
          <div
            className="docs-table-wrap"
            tabIndex={0}
            role="region"
            aria-label={`Supported models for ${supportedOperation}`}
          >
            <table className="docs-table">
              <thead>
                <tr>
                  <th scope="col">Model</th>
                  <th scope="col">Creator</th>
                  <th scope="col">Routes</th>
                  <th scope="col">Lowest price</th>
                  <th scope="col">Single-call API</th>
                </tr>
              </thead>
              <tbody>
                {supportedModels.map((model) => (
                  <tr key={model.modelId}>
                    <td>
                      <div className={styles.modelCell}>
                        <div className={styles.modelNameRow}>
                          <a href={model.seriesPath} className={styles.modelNameLink}>
                            <ModelIcon modelId={model.modelId} size={16} inline />
                            {model.name}
                          </a>
                          {model.openWeights && (
                            <span className={styles.openTag}>Open weights</span>
                          )}
                          {model.lifecycleLabel && <small>{model.lifecycleLabel}</small>}
                        </div>
                        <code>{model.modelId}</code>
                      </div>
                    </td>
                    <td>{model.creator}</td>
                    <td>
                      {model.routeCount} {model.routeCount === 1 ? 'route' : 'routes'}
                    </td>
                    <td>
                      <span
                        className={
                          model.lowestPriceLabel === 'Unknown'
                            ? styles.priceUnknown
                            : styles.priceValue
                        }
                      >
                        {model.lowestPriceLabel}
                      </span>
                    </td>
                    <td>
                      <a href={model.apiDetailPath}>
                        <code>GET {model.apiDetailPath}</code>
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </article>
  );
}
