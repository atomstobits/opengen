'use client';

import { startTransition, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { usePublicOrigin } from '../../public-origin';
import { apiTools } from '../tool-links';
import { CopyButton } from '../../ui';
import { CodeTabs } from '../code-tabs';
import { API_TAG_LABELS, API_TAG_ORDER, endpointAnchor } from './baseline';
import styles from './explorer.module.css';
import {
  buildEndpointTabs,
  parseOpenApiDocument,
  type ExplorerEndpoint,
  type ExplorerParameter,
  type ExplorerResponse,
  type HttpMethod,
} from './snippets';

export type { ExplorerEndpoint, ExplorerParameter, ExplorerResponse, HttpMethod };

function EndpointCard({
  endpoint,
  origin,
  defaultOpen,
}: {
  endpoint: ExplorerEndpoint;
  origin: string;
  defaultOpen: boolean;
}) {
  const anchorId = endpointAnchor(endpoint);
  const [hasOpened, setHasOpened] = useState(defaultOpen);
  useEffect(() => {
    if (defaultOpen) setHasOpened(true);
  }, [defaultOpen]);
  const showBody = defaultOpen || hasOpened;
  const snippetTabs = useMemo(
    () => (showBody ? buildEndpointTabs(endpoint, origin) : []),
    [showBody, endpoint, origin],
  );
  const methodClass = styles[`method${endpoint.method}` as keyof typeof styles] ?? '';

  return (
    <details
      id={anchorId}
      open={defaultOpen || undefined}
      className={styles.endpoint}
      data-testid="openapi-endpoint"
      data-operation-id={endpoint.operationId ?? anchorId}
      onToggle={(event) => {
        if (event.currentTarget.open && !hasOpened) setHasOpened(true);
      }}
    >
      <summary className={styles.endpointSummary}>
        <span className={`${styles.method} ${methodClass}`}>{endpoint.method}</span>
        <code className={styles.endpointPath}>{endpoint.path}</code>
        <span className={styles.endpointTitle}>{endpoint.summary}</span>
        <span className={styles.endpointMeta}>
          {endpoint.operationId && <span className={styles.opTag}>{endpoint.operationId}</span>}
          <a
            href={`#${anchorId}`}
            className={styles.anchorLink}
            aria-label={`Direct link to ${endpoint.operationId ?? endpoint.id}`}
            title="Direct link"
            onClick={(event) => event.stopPropagation()}
          >
            #
          </a>
        </span>
      </summary>
      {showBody && (
        <div className={styles.endpointBody}>
          {endpoint.description && <p className={styles.description}>{endpoint.description}</p>}
          <div className={styles.badgesRow}>
            {apiTools[anchorId] && (
              <a href={'/docs/mcp#' + apiTools[anchorId]}>MCP · {apiTools[anchorId]} →</a>
            )}
            <span>
              Auth:{' '}
              <code>
                {endpoint.publicAccess ? 'Public (no auth required)' : 'Bearer token or session'}
              </code>
            </span>
            {endpoint.requiresIdempotencyKey && (
              <span>
                Header: <code>Idempotency-Key</code> required
              </span>
            )}
            <span>
              Tags: <code>{endpoint.tags.join(', ')}</code>
            </span>
          </div>

          {endpoint.parameters.length > 0 && (
            <div className={styles.sectionBlock}>
              <h3>Parameters</h3>
              <div className={styles.tableWrap}>
                <table className={styles.paramTable}>
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">In</th>
                      <th scope="col">Type</th>
                      <th scope="col">Required</th>
                      <th scope="col">Description</th>
                    </tr>
                  </thead>
                  <tbody>
                    {endpoint.parameters.map((param) => (
                      <tr key={`${param.in}:${param.name}`}>
                        <td>
                          <code>{param.name}</code>
                        </td>
                        <td>{param.in}</td>
                        <td>
                          <code>{param.schemaType ?? 'string'}</code>
                        </td>
                        <td>{param.required ? 'Yes' : 'No'}</td>
                        <td>{param.description ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {endpoint.requestSchemaJson && (
            <div className={styles.sectionBlock}>
              <h3>
                Request body
                {endpoint.requestContentTypes.length > 0
                  ? ` (${endpoint.requestContentTypes.join(', ')})`
                  : ''}
              </h3>
              <div className={styles.codePanel}>
                <div className={styles.codeHeader}>
                  <span>JSON Schema</span>
                  <CopyButton text={endpoint.requestSchemaJson} label="Copy schema" />
                </div>
                <pre className={styles.schemaPre} tabIndex={0} aria-label="Request JSON Schema">
                  <code>{endpoint.requestSchemaJson}</code>
                </pre>
              </div>
            </div>
          )}

          {endpoint.responses.length > 0 && (
            <div className={styles.sectionBlock}>
              <h3>Responses</h3>
              <div className={styles.tableWrap}>
                <table className={styles.paramTable}>
                  <thead>
                    <tr>
                      <th scope="col">Status</th>
                      <th scope="col">Description</th>
                      <th scope="col">Payload</th>
                    </tr>
                  </thead>
                  <tbody>
                    {endpoint.responses.map((response) => (
                      <tr key={response.status}>
                        <td>
                          <code>{response.status}</code>
                        </td>
                        <td>{response.description || '—'}</td>
                        <td>
                          {response.schemaSummary ? (
                            <code>{response.schemaSummary}</code>
                          ) : response.contentTypes.length > 0 ? (
                            <code>{response.contentTypes.join(', ')}</code>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className={styles.sectionBlock}>
            <h3>Executable examples</h3>
            <CodeTabs
              tabs={snippetTabs}
              ariaLabel={`Code examples for ${endpoint.method} ${endpoint.path}`}
            />
          </div>
        </div>
      )}
    </details>
  );
}

const METHODS: readonly ('ALL' | HttpMethod)[] = ['ALL', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

function sortTags(tags: Iterable<string>): string[] {
  const orderMap = new Map<string, number>(API_TAG_ORDER.map((tag, index) => [tag, index]));
  return Array.from(new Set(tags)).sort((a, b) => {
    const ai = orderMap.get(a) ?? 999;
    const bi = orderMap.get(b) ?? 999;
    return ai !== bi ? ai - bi : a.localeCompare(b);
  });
}

function tagTitle(tag: string): string {
  return API_TAG_LABELS[tag] ?? `${tag.slice(0, 1).toUpperCase()}${tag.slice(1)}`;
}

function safeDecodeFragment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export function OpenApiExplorer({ initialEndpoints }: { initialEndpoints: ExplorerEndpoint[] }) {
  const origin = usePublicOrigin();
  const [endpoints, setEndpoints] = useState<ExplorerEndpoint[]>(initialEndpoints);
  const [specState, setSpecState] = useState<'loading' | 'live' | 'fallback'>('loading');
  const [specMeta, setSpecMeta] = useState<{
    specVersion: string;
    version: string;
    description?: string;
  } | null>(null);
  const [query, setQuery] = useState('');
  const [selectedMethod, setSelectedMethod] = useState<'ALL' | HttpMethod>('ALL');
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [hashTarget, setHashTarget] = useState<string>('');
  const pendingScrollTargetRef = useRef<string | null>(null);
  const endpointsRef = useRef<ExplorerEndpoint[]>(endpoints);
  endpointsRef.current = endpoints;

  useEffect(() => {
    const syncHash = () => {
      const id = safeDecodeFragment(window.location.hash.replace(/^#/, ''));
      if (id === null) {
        setHashTarget('');
        pendingScrollTargetRef.current = null;
        return;
      }
      setHashTarget(id);
      if (!id) {
        pendingScrollTargetRef.current = null;
        return;
      }
      const el = document.getElementById(id);
      if (el) {
        pendingScrollTargetRef.current = null;
        if (el.tagName === 'DETAILS') {
          (el as HTMLDetailsElement).open = true;
        }
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      const currentEndpoints = endpointsRef.current;
      const isKnownGroup =
        id.startsWith('group-') &&
        currentEndpoints.some((ep) => `group-${ep.tags[0] ?? 'general'}` === id);
      const isKnownEndpoint = currentEndpoints.some((ep) => endpointAnchor(ep) === id);
      pendingScrollTargetRef.current = id;
      if (isKnownGroup || isKnownEndpoint) {
        setQuery('');
        setSelectedMethod('ALL');
        setSelectedTag('all');
      }
    };
    syncHash();
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);

  useEffect(() => {
    const targetId = pendingScrollTargetRef.current;
    if (!targetId) return;
    if (document.getElementById(targetId)) return;
    const isKnownGroup =
      targetId.startsWith('group-') &&
      endpoints.some((ep) => `group-${ep.tags[0] ?? 'general'}` === targetId);
    const isKnownEndpoint = endpoints.some((ep) => endpointAnchor(ep) === targetId);
    if (isKnownGroup || isKnownEndpoint) {
      setQuery('');
      setSelectedMethod('ALL');
      setSelectedTag('all');
    }
  }, [endpoints]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/openapi.json', {
      signal: controller.signal,
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    })
      .then(async (response) => {
        if (!response.ok) {
          setSpecState('fallback');
          return;
        }
        const json: unknown = await response.json();
        const parsed = parseOpenApiDocument(json);
        if (parsed && parsed.endpoints.length > 0) {
          startTransition(() => {
            setEndpoints(parsed.endpoints);
            setSpecMeta({
              specVersion: parsed.specVersion,
              version: parsed.version,
              description: parsed.description,
            });
            setSpecState('live');
          });
        } else {
          setSpecState('fallback');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setSpecState('fallback');
      });
    return () => controller.abort();
  }, []);

  const orderedTags = useMemo(() => {
    const unique = new Set<string>();
    for (const ep of endpoints) {
      for (const tag of ep.tags) unique.add(tag);
    }
    return sortTags(unique);
  }, [endpoints]);

  const tagFilters = useMemo(() => ['all', ...orderedTags], [orderedTags]);
  const effectiveTag = tagFilters.includes(selectedTag) ? selectedTag : 'all';

  const deferredQuery = useDeferredValue(query);
  const deferredMethod = useDeferredValue(selectedMethod);
  const deferredTag = useDeferredValue(effectiveTag);

  const filtered = useMemo(() => {
    const needle = deferredQuery.trim().toLowerCase();
    return endpoints.filter((ep) => {
      if (deferredMethod !== 'ALL' && ep.method !== deferredMethod) return false;
      if (deferredTag !== 'all' && !ep.tags.includes(deferredTag)) return false;
      if (!needle) return true;
      return (
        ep.path.toLowerCase().includes(needle) ||
        (ep.operationId?.toLowerCase().includes(needle) ?? false) ||
        ep.summary.toLowerCase().includes(needle) ||
        (ep.description?.toLowerCase().includes(needle) ?? false) ||
        ep.tags.some((t) => t.toLowerCase().includes(needle))
      );
    });
  }, [endpoints, deferredQuery, deferredMethod, deferredTag]);

  const groupedEndpoints = useMemo(() => {
    const groups = new Map<string, ExplorerEndpoint[]>();
    for (const ep of filtered) {
      const primaryTag = ep.tags[0] ?? 'general';
      const list = groups.get(primaryTag) ?? [];
      list.push(ep);
      groups.set(primaryTag, list);
    }
    return sortTags(groups.keys()).map((tag) => ({
      tag,
      label: tagTitle(tag),
      items: groups.get(tag) ?? [],
    }));
  }, [filtered]);

  useEffect(() => {
    const targetId = pendingScrollTargetRef.current;
    if (!targetId) return;
    const el = document.getElementById(targetId);
    if (!el) return;
    pendingScrollTargetRef.current = null;
    if (el.tagName === 'DETAILS') {
      (el as HTMLDetailsElement).open = true;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [groupedEndpoints]);

  return (
    <section className={styles.explorer} aria-label="Interactive OpenAPI explorer">
      <div className={styles.statusBar} data-testid="openapi-status">
        <div className={styles.statusLead}>
          <span
            className={`${styles.specBadge} ${specState === 'live' ? styles.specBadgeLive : ''}`}
          >
            {specState === 'live'
              ? `OpenAPI ${specMeta?.specVersion ?? '3.1.0'} · v${specMeta?.version ?? '0.1.6'}`
              : 'Public Developer API baseline'}
          </span>
          <span>
            {specState === 'live'
              ? `Live /openapi.json (${endpoints.length} endpoints)`
              : specState === 'loading'
                ? `${endpoints.length} public endpoints`
                : `${endpoints.length} baseline endpoints (offline preview)`}
          </span>
        </div>
        <a href="/openapi.json">Download /openapi.json ↗</a>
      </div>

      <div className={styles.controls}>
        <div className={styles.searchRow}>
          <input
            type="search"
            className={styles.searchInput}
            aria-label="Filter endpoints"
            placeholder="Search path, operationId, or description (e.g. models, generations, estimate, assets)…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <span className={styles.count}>
            {filtered.length} of {endpoints.length} endpoints
          </span>
        </div>

        <div
          className={styles.filterRow}
          role="group"
          aria-label="Filter by HTTP method"
          data-early-click
        >
          <span className={styles.filterLabel}>Method</span>
          {METHODS.map((method) => (
            <button
              key={method}
              type="button"
              className={styles.filterPill}
              aria-pressed={selectedMethod === method}
              onClick={() => setSelectedMethod(method)}
            >
              {method}
            </button>
          ))}
        </div>

        <div
          className={styles.filterRow}
          role="group"
          aria-label="Filter by API group"
          data-early-click
        >
          <span className={styles.filterLabel}>Group</span>
          {tagFilters.map((tag) => (
            <button
              key={tag}
              type="button"
              className={styles.filterPill}
              aria-pressed={effectiveTag === tag}
              onClick={() => setSelectedTag(tag)}
            >
              {tag === 'all' ? 'All groups' : tagTitle(tag)}
            </button>
          ))}
        </div>
      </div>

      {groupedEndpoints.length === 0 ? (
        <div className={styles.emptyState}>
          No endpoints match your current filters. Clear the search or choose “All groups”.
        </div>
      ) : (
        <div className={styles.groupList}>
          {groupedEndpoints.map((group) => (
            <section
              key={group.tag}
              id={`group-${group.tag}`}
              className={styles.tagGroup}
              aria-labelledby={`group-${group.tag}-heading`}
            >
              <div className={styles.tagGroupHeader}>
                <h2 id={`group-${group.tag}-heading`} className={styles.tagGroupHeading}>
                  {group.label}
                </h2>
                <span className={styles.tagGroupCount}>
                  {group.items.length} {group.items.length === 1 ? 'endpoint' : 'endpoints'}
                </span>
              </div>
              <div className={styles.endpointList}>
                {group.items.map((endpoint) => {
                  const anchor = endpointAnchor(endpoint);
                  return (
                    <EndpointCard
                      key={endpoint.id}
                      endpoint={endpoint}
                      origin={origin}
                      defaultOpen={hashTarget === anchor}
                    />
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
