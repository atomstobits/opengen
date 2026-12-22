'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  catalog,
  getModelProvider,
  getModelRoutes,
  getSeriesForModel,
  seriesHref,
} from '@media-router/catalog';
import type { Model } from '@media-router/contracts';
import { CopyForAgentButton } from '../agent-copy-button';
import { withExpectedCosts } from '@media-router/catalog/expected-costs';
import { formatRouteUnitPrice, summarizeVariantCardPricing } from '../route-pricing-comparison';
import { ProviderIcon } from '../brand-icons';
import { AppLink, Icon } from '../ui';
import styles from './console.module.css';

type ModalityFilter = 'all' | 'video' | 'image' | 'audio';

interface SearchEntry {
  model: Model;
  providerId: string;
  providerName: string;
  seriesName?: string;
  seriesPath?: string;
  playgroundHref: string;
  priceLabel: string | null;
  routeCount: number;
  haystack: string;
}

type BaseSearchEntry = Omit<SearchEntry, 'priceLabel'> & {
  routes: ReturnType<typeof getModelRoutes>;
};

let cachedBaseEntries: BaseSearchEntry[] | null = null;
const cachedPriceLabels = new Map<string, string | null>();

function getBaseEntries(): BaseSearchEntry[] {
  if (cachedBaseEntries) return cachedBaseEntries;
  cachedBaseEntries = catalog.models.map((model) => {
    const series = getSeriesForModel(model.id);
    const provider = series ? getModelProvider(series.providerId) : undefined;
    const routes = getModelRoutes(model.id, catalog).filter((r) => r.status !== 'retired');
    const operations = [...new Set(routes.flatMap((route) => route.operations))];
    const haystack = [
      model.name,
      model.id,
      model.creator,
      model.modality,
      model.description,
      series?.name,
      provider?.name,
      ...model.aliases,
      ...operations,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return {
      model,
      routes,
      providerId: series?.providerId ?? model.id.split('/')[0] ?? '',
      providerName: provider?.name ?? model.creator,
      seriesName: series?.name,
      seriesPath: seriesHref(model.id),
      playgroundHref: `/playground?model=${encodeURIComponent(model.id)}`,
      routeCount: routes.length,
      haystack,
    };
  });
  return cachedBaseEntries;
}

function getPriceLabel(entry: BaseSearchEntry): string | null {
  if (cachedPriceLabels.has(entry.model.id)) {
    return cachedPriceLabels.get(entry.model.id) ?? null;
  }
  const pricing = summarizeVariantCardPricing(
    entry.model,
    withExpectedCosts(entry.routes),
    catalog,
  );
  const label = pricing.lowest
    ? formatRouteUnitPrice(
        pricing.lowest.usdMicros,
        pricing.lowest.unit,
        pricing.lowest.approximate,
      )
    : null;
  cachedPriceLabels.set(entry.model.id, label);
  return label;
}

const MODALITY_TABS: { id: ModalityFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'video', label: 'Video' },
  { id: 'image', label: 'Image' },
  { id: 'audio', label: 'Audio' },
];

function modalityBadgeClass(modality: Model['modality']): string {
  if (modality === 'video') return `${styles.searchModality} ${styles.searchModalityVideo}`;
  if (modality === 'image') return `${styles.searchModality} ${styles.searchModalityImage}`;
  return `${styles.searchModality} ${styles.searchModalityAudio}`;
}

export function DashboardModelSearch() {
  const [query, setQuery] = useState('');
  const [modality, setModality] = useState<ModalityFilter>('all');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const inputId = useId();
  const listboxId = useId();

  const matches = useMemo<SearchEntry[]>(() => {
    if (!open) return [];
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return getBaseEntries()
      .filter((entry) => {
        if (modality !== 'all' && entry.model.modality !== modality) return false;
        return tokens.every((token) => entry.haystack.includes(token));
      })
      .map((entry) => ({
        model: entry.model,
        providerId: entry.providerId,
        providerName: entry.providerName,
        seriesName: entry.seriesName,
        seriesPath: entry.seriesPath,
        playgroundHref: entry.playgroundHref,
        priceLabel: getPriceLabel(entry),
        routeCount: entry.routeCount,
        haystack: entry.haystack,
      }));
  }, [open, modality, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, modality]);

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onGlobalKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onGlobalKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, []);

  const showDropdown = open;
  const activeOptionId =
    showDropdown && activeIndex >= 0 && activeIndex < matches.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  useEffect(() => {
    if (!activeOptionId) return;
    document.getElementById(activeOptionId)?.scrollIntoView({ block: 'nearest' });
  }, [activeOptionId]);

  return (
    <div className={styles.searchDock} ref={containerRef}>
      <div className={styles.searchBarRow}>
        <div className={styles.searchInputWrap}>
          <span className={styles.searchLeadingIcon} aria-hidden="true">
            <Icon name="search" size={16} />
          </span>
          <input
            ref={inputRef}
            id={inputId}
            name="q"
            type="search"
            role="combobox"
            aria-label="Search models"
            aria-expanded={showDropdown}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={activeOptionId}
            className={styles.searchInput}
            value={query}
            placeholder={`Search ${catalog.models.length} models by name, provider, or task…`}
            onFocus={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setOpen(false);
                inputRef.current?.blur();
              } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                setOpen(true);
                setActiveIndex((current) => (matches.length ? (current + 1) % matches.length : 0));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setOpen(true);
                setActiveIndex((current) =>
                  matches.length ? (current - 1 + matches.length) % matches.length : 0,
                );
              } else if (event.key === 'Enter' && matches[activeIndex]) {
                event.preventDefault();
                window.location.assign(matches[activeIndex].playgroundHref);
              }
            }}
          />
          {query ? (
            <button
              type="button"
              className={styles.searchClearBtn}
              aria-label="Clear model search"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
            >
              <Icon name="close" size={14} />
            </button>
          ) : (
            <kbd className={styles.searchShortcut} aria-hidden="true">
              ⌘K
            </kbd>
          )}
        </div>
        <div
          className={styles.searchModalityPills}
          role="group"
          aria-label="Filter models by modality"
        >
          {MODALITY_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={
                modality === tab.id
                  ? `${styles.searchModalityBtn} ${styles.searchModalityBtnActive}`
                  : styles.searchModalityBtn
              }
              aria-pressed={modality === tab.id}
              onClick={() => {
                setModality(tab.id);
                setOpen(true);
                inputRef.current?.focus();
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {showDropdown && (
        <div
          className={styles.searchDropdown}
          id={listboxId}
          role="listbox"
          aria-label="Matching models"
        >
          {matches.length > 0 ? (
            <ul className={styles.searchResults}>
              {matches.map((entry, index) => (
                <li
                  key={entry.model.id}
                  id={`${listboxId}-opt-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  className={
                    index === activeIndex
                      ? `${styles.searchResultRow} ${styles.searchResultRowActive}`
                      : styles.searchResultRow
                  }
                  onMouseEnter={() => setActiveIndex(index)}
                >
                  <AppLink
                    href={entry.playgroundHref}
                    className={styles.searchResultMain}
                    onClick={() => setOpen(false)}
                  >
                    <span className={modalityBadgeClass(entry.model.modality)}>
                      {entry.model.modality}
                    </span>
                    <span className={styles.searchResultText}>
                      <strong>{entry.model.name}</strong>
                      <small className={styles.searchProviderLine}>
                        <ProviderIcon providerId={entry.providerId} size={13} />
                        <span>
                          {entry.providerName} · <code>{entry.model.id}</code>
                        </span>
                      </small>
                    </span>
                    <span className={styles.searchResultMeta}>
                      {entry.priceLabel && (
                        <span className={styles.searchResultPrice}>{entry.priceLabel}</span>
                      )}
                      <span className={styles.searchResultRoutes}>
                        {entry.routeCount} {entry.routeCount === 1 ? 'route' : 'routes'}
                      </span>
                    </span>
                  </AppLink>
                  <div className={styles.searchRowActions}>
                    <CopyForAgentButton
                      modelId={entry.model.id}
                      variant="table"
                      ariaLabel={`Agent prompt (${entry.model.name})`}
                    />
                    {entry.seriesPath && (
                      <AppLink
                        href={entry.seriesPath}
                        className={styles.searchCompareLink}
                        aria-label={`Compare providers for ${entry.model.name}`}
                        onClick={() => setOpen(false)}
                      >
                        Compare
                      </AppLink>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.searchEmpty}>
              No models match “{query.trim()}”. Try a provider name like ByteDance, Kling, or
              OpenAI.
            </p>
          )}
          <div className={styles.searchDropdownFooter}>
            <span role="status">
              {matches.length} {matches.length === 1 ? 'model' : 'models'} · Scroll or search to
              jump into Playground.
            </span>
            <AppLink
              href={query.trim() ? `/models?q=${encodeURIComponent(query.trim())}` : '/models'}
              className={styles.panelAction}
              onClick={() => setOpen(false)}
            >
              Browse all {catalog.models.length} models <Icon name="arrow" size={13} />
            </AppLink>
          </div>
        </div>
      )}
    </div>
  );
}
