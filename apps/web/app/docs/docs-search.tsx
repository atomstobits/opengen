'use client';

import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import type { DocsSearchItem } from '@media-router/docs';
import { ModelIcon } from '../brand-icons';
import { Icon } from '../ui';
import styles from './docs-search.module.css';

const OPEN_EVENT = 'opengen-docs-search-open';

type KindFilter = 'all' | DocsSearchItem['kind'];

const KIND_FILTERS: readonly { id: KindFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'doc', label: 'Docs' },
  { id: 'guide', label: 'Guides' },
  { id: 'client', label: 'Clients' },
  { id: 'api', label: 'API' },
  { id: 'mcp', label: 'MCP' },
  { id: 'model', label: 'Models' },
];

const KIND_LABEL: Record<DocsSearchItem['kind'], string> = {
  doc: 'Doc',
  guide: 'Guide',
  client: 'Client',
  api: 'API',
  mcp: 'MCP',
  model: 'Model',
};

const KIND_CLASS: Record<DocsSearchItem['kind'], string> = {
  doc: styles.kindDoc!,
  guide: styles.kindGuide!,
  client: styles.kindClient!,
  api: styles.kindApi!,
  mcp: styles.kindMcp!,
  model: styles.kindModel!,
};

interface IndexedSearchItem {
  readonly item: DocsSearchItem;
  readonly idLower: string;
  readonly titleLower: string;
  readonly pathLower: string;
  readonly sectionLower: string;
  readonly summaryLower: string;
  readonly keywordsLower: readonly string[];
}

function indexSearchItems(items: readonly DocsSearchItem[]): IndexedSearchItem[] {
  return items.map((item) => ({
    item,
    idLower: item.id.toLowerCase(),
    titleLower: item.title.toLowerCase(),
    pathLower: item.path.toLowerCase(),
    sectionLower: item.section.toLowerCase(),
    summaryLower: item.summary.toLowerCase(),
    keywordsLower: item.keywords.map((keyword) => keyword.toLowerCase()),
  }));
}

function scoreItem(indexed: IndexedSearchItem, needle: string, tokens: readonly string[]): number {
  const {
    item,
    idLower,
    titleLower: title,
    pathLower: path,
    sectionLower: section,
    summaryLower: summary,
    keywordsLower: keywords,
  } = indexed;

  if (!needle) {
    // Default helpful ordering when query is empty
    const basePriority: Record<DocsSearchItem['kind'], number> = {
      doc: 60,
      guide: 50,
      client: 40,
      api: 30,
      mcp: 20,
      model: 10,
    };
    return basePriority[item.kind];
  }

  let score = 0;
  // An exact variant ID or display name must beat a derivative with more keyword hits.
  if (
    title === needle ||
    path === needle ||
    (item.kind === 'model' && idLower === 'model:' + needle)
  )
    return 10000;
  else if (title.startsWith(needle)) score += 140;
  else if (title.includes(needle)) score += 95;

  if (path.includes(needle)) score += 60;
  if (keywords.some((kw) => kw === needle)) score += 120;
  else if (keywords.some((kw) => kw.includes(needle))) score += 55;
  if (summary.includes(needle)) score += 35;
  if (section.includes(needle)) score += 20;

  let matchedTokens = 0;
  for (const token of tokens) {
    if (
      title.includes(token) ||
      path.includes(token) ||
      summary.includes(token) ||
      section.includes(token) ||
      keywords.some((kw) => kw.includes(token))
    ) {
      matchedTokens += 1;
      if (title.includes(token)) score += 22;
      else if (keywords.some((kw) => kw.includes(token))) score += 16;
      else score += 8;
    }
  }

  if (tokens.length > 1 && matchedTokens < tokens.length) {
    return 0;
  }

  return score;
}

function filterSearchItems(
  items: readonly IndexedSearchItem[],
  rawQuery: string,
  kindFilter: KindFilter,
): DocsSearchItem[] {
  const needle = rawQuery.trim().toLowerCase();
  const tokens = needle.split(/\s+/).filter(Boolean);
  const pool =
    kindFilter === 'all' ? items : items.filter((entry) => entry.item.kind === kindFilter);

  const scored: { item: DocsSearchItem; score: number }[] = [];
  for (const entry of pool) {
    const score = scoreItem(entry, needle, tokens);
    if (score > 0) scored.push({ item: entry.item, score });
  }
  scored.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
  return scored.slice(0, 30).map((entry) => entry.item);
}

export function DocsSearchTrigger({ variant = 'sidebar' }: { variant?: 'sidebar' | 'mobile' }) {
  return (
    <button
      type="button"
      className={variant === 'mobile' ? styles.mobileTrigger : styles.sidebarTrigger}
      data-testid={variant === 'mobile' ? 'docs-search-mobile-trigger' : 'docs-search-trigger'}
      aria-label="Search documentation, API endpoints, MCP tools, and models"
      data-early-click="open"
      onClick={(event) => {
        window.dispatchEvent(
          new CustomEvent<HTMLElement | null>(OPEN_EVENT, { detail: event.currentTarget }),
        );
      }}
    >
      <span className={styles.triggerLeft}>
        <Icon name="search" size={15} />
        <span>{variant === 'mobile' ? 'Search' : 'Search docs…'}</span>
      </span>
      {variant === 'sidebar' && <kbd className={styles.kbd}>⌘K</kbd>}
    </button>
  );
}

function DocsSearchModal({
  items,
  loading,
  failed,
  onClose,
  onClearOpener,
}: {
  items: readonly IndexedSearchItem[];
  loading: boolean;
  failed: boolean;
  onClose: () => void;
  onClearOpener: () => void;
}) {
  const router = useRouter();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const deferredQuery = useDeferredValue(query);
  const deferredKindFilter = useDeferredValue(kindFilter);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(focusTimer);
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const results = useMemo(
    () => filterSearchItems(items, deferredQuery, deferredKindFilter),
    [items, deferredQuery, deferredKindFilter],
  );

  const showResults = !loading && !failed && results.length > 0;
  const safeActiveIndex = results.length > 0 ? Math.min(activeIndex, results.length - 1) : -1;

  useEffect(() => {
    if (safeActiveIndex < 0) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-result-index="${safeActiveIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [safeActiveIndex]);

  function navigateTo(item: DocsSearchItem) {
    onClearOpener();
    const url = new URL(item.path, window.location.origin);
    if (url.pathname === window.location.pathname && url.hash) {
      // Native hash navigation also notifies the MCP and OpenAPI disclosures.
      if (url.hash === window.location.hash) {
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        document.getElementById(url.hash.slice(1))?.scrollIntoView();
      } else window.location.hash = url.hash;
      return;
    }
    router.push(item.path);
  }

  return createPortal(
    <div
      className={styles.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search OpenGen documentation"
        className={styles.dialog}
        data-testid="docs-search-modal"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (results.length > 0) {
              setActiveIndex((prev) => (prev + 1) % results.length);
            }
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (results.length > 0) {
              setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
            }
          } else if (
            event.key === 'Enter' &&
            !loading &&
            !failed &&
            !(
              event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement
            )
          ) {
            const isSynced = query === deferredQuery && kindFilter === deferredKindFilter;
            const liveResults = isSynced ? results : filterSearchItems(items, query, kindFilter);
            const target = isSynced
              ? safeActiveIndex >= 0
                ? liveResults[safeActiveIndex]
                : undefined
              : liveResults[0];
            if (target) {
              event.preventDefault();
              navigateTo(target);
            }
          }
        }}
      >
        <div className={styles.inputRow}>
          <span className={styles.inputIcon} aria-hidden="true">
            <Icon name="search" size={18} />
          </span>
          <input
            ref={inputRef}
            type="search"
            className={styles.input}
            data-testid="docs-search-input"
            role="combobox"
            aria-expanded={showResults}
            aria-controls={showResults ? listId : undefined}
            aria-activedescendant={
              showResults && safeActiveIndex >= 0
                ? `${listId}-option-${safeActiveIndex}`
                : undefined
            }
            aria-label="Search docs, guides, clients, API endpoints, MCP tools, and models"
            placeholder="Search docs, guides, clients, endpoints, MCP tools, or models…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
          />
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Close search"
          >
            Esc
          </button>
        </div>

        <div className={styles.filters} role="group" aria-label="Filter search category">
          {KIND_FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              className={styles.filterBtn}
              aria-pressed={kindFilter === filter.id}
              onClick={() => {
                setKindFilter(filter.id);
                setActiveIndex(0);
              }}
            >
              {filter.label}
            </button>
          ))}
        </div>

        {loading || failed ? (
          <div role="status" className={styles.empty}>
            {loading ? (
              'Loading docs…'
            ) : (
              <>
                Search unavailable. <a href="/docs">Browse docs</a>
              </>
            )}
          </div>
        ) : results.length === 0 ? (
          <div className={styles.empty} role="status">
            No matches for “<span className="og-private-text">{query}</span>”. Try a model ID, an
            operation or a status code.
          </div>
        ) : (
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label="Search results"
            className={styles.results}
          >
            {results.map((item, index) => {
              const isActive = index === safeActiveIndex;
              return (
                <li
                  key={item.id}
                  id={`${listId}-option-${index}`}
                  role="option"
                  aria-selected={isActive}
                  data-result-index={index}
                  className={styles.resultItem}
                >
                  <a
                    href={item.path}
                    className={`${styles.resultLink} ${isActive ? styles.resultLinkActive : ''}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={(event) => {
                      if (
                        event.metaKey ||
                        event.ctrlKey ||
                        event.shiftKey ||
                        event.altKey ||
                        event.button !== 0
                      ) {
                        return;
                      }
                      event.preventDefault();
                      navigateTo(item);
                    }}
                  >
                    <div className={styles.resultTop}>
                      <span className={styles.resultTitle}>
                        {item.kind === 'model' && (
                          <ModelIcon modelId={item.id.slice('model:'.length)} size={17} inline />
                        )}
                        {item.title}
                      </span>
                      <span className={`${styles.kindBadge} ${KIND_CLASS[item.kind]}`}>
                        {KIND_LABEL[item.kind]}
                      </span>
                    </div>
                    <span className={styles.resultSummary}>{item.summary}</span>
                    <span className={styles.resultMeta}>
                      {item.section} · {item.path}
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}

        <div className={styles.footer}>
          <span>
            {results.length} {results.length === 1 ? 'result' : 'results'} · {items.length} indexed
          </span>
          <div className={styles.footerHints} aria-hidden="true">
            <span>↑↓ Navigate</span>
            <span>↵ Open</span>
            <span>Esc Close</span>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function DocsSearch() {
  const [items, setItems] = useState<IndexedSearchItem[]>();
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLElement | null>(null);

  const openModal = (opener?: HTMLElement | null) => {
    openerRef.current =
      opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setOpen(true);
  };

  const closeModal = () => {
    setOpen(false);
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) {
      requestAnimationFrame(() => opener.focus());
    }
  };

  const clearOpenerAndClose = () => {
    setOpen(false);
    openerRef.current = null;
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((current) => {
          if (current) {
            const opener = openerRef.current;
            openerRef.current = null;
            if (opener && opener.isConnected) requestAnimationFrame(() => opener.focus());
            return false;
          }
          openerRef.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
          return true;
        });
      }
    };
    const onOpenEvent = (event: Event) => {
      const custom = event as CustomEvent<HTMLElement | null>;
      openModal(custom.detail ?? null);
    };
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener(OPEN_EVENT, onOpenEvent);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(OPEN_EVENT, onOpenEvent);
    };
  }, []);

  useEffect(() => {
    if (!open || items) return;
    const request = new AbortController();
    setFailed(false);
    fetch('/docs/search-index.json', { signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Search index unavailable');
        const data: DocsSearchItem[] = await response.json();
        if (!Array.isArray(data)) throw new Error('Invalid index');
        if (!request.signal.aborted) setItems(indexSearchItems(data));
      })
      .catch(() => {
        if (!request.signal.aborted) setFailed(true);
      });
    return () => request.abort();
  }, [open, items]);
  if (!open || typeof document === 'undefined') return null;

  return (
    <DocsSearchModal
      loading={!items && !failed}
      failed={failed}
      items={items ?? []}
      onClose={closeModal}
      onClearOpener={clearOpenerAndClose}
    />
  );
}
