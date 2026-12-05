'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { getModelProvider, getModelRoutes, getSeriesForModel } from '@media-router/catalog';
import type { Catalog, Model, Operation } from '@media-router/contracts';
import { ProviderIcon } from './brand-icons';
import { formatRouteUnitPrice, summarizeVariantCardPricing } from './route-pricing-comparison';
import { Icon } from './ui';
import styles from './playground-selectors.module.css';

type ModalityFilter = 'all' | 'video' | 'image' | 'audio';

interface PickerEntry {
  model: Model;
  providerId: string;
  providerName: string;
  routeCount: number;
  priceLabel: string | null;
  haystack: string;
}

const MODALITY_FILTERS: { id: ModalityFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'video', label: 'Video' },
  { id: 'image', label: 'Image' },
  { id: 'audio', label: 'Audio' },
];

const cachedPriceLabels = new Map<string, string | null>();

function getCachedPriceLabel(model: Model, catalog: Catalog): string | null {
  const key = `${catalog.models.length}:${catalog.routes.length}:${model.id}`;
  if (cachedPriceLabels.has(key)) return cachedPriceLabels.get(key) ?? null;
  const routes = getModelRoutes(model.id, catalog).filter((r) => r.status !== 'retired');
  const pricing = summarizeVariantCardPricing(model, routes, catalog);
  const label = pricing.lowest
    ? formatRouteUnitPrice(
        pricing.lowest.usdMicros,
        pricing.lowest.unit,
        pricing.lowest.approximate,
      )
    : null;
  cachedPriceLabels.set(key, label);
  return label;
}

function modalityBadgeClass(modality: Model['modality']): string {
  if (modality === 'video') return `${styles.modalityBadge} ${styles.modalityVideo}`;
  if (modality === 'image') return `${styles.modalityBadge} ${styles.modalityImage}`;
  return `${styles.modalityBadge} ${styles.modalityAudio}`;
}

export function PlaygroundModelSelector({
  catalog,
  selectedModel,
  onSelectModel,
}: {
  catalog: Catalog;
  selectedModel: Model;
  onSelectModel: (modelId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [modality, setModality] = useState<ModalityFilter>('all');
  const [activeIndex, setActiveIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listboxId = useId();

  const selectedSeries = getSeriesForModel(selectedModel.id);
  const selectedProviderId = selectedSeries?.providerId ?? selectedModel.id.split('/')[0] ?? '';

  const baseEntries = useMemo(() => {
    if (!open) return [];
    return catalog.models.map((model) => {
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
        providerId: series?.providerId ?? model.id.split('/')[0] ?? '',
        providerName: provider?.name ?? model.creator,
        routeCount: routes.length,
        priceLabel: getCachedPriceLabel(model, catalog),
        haystack,
      } satisfies PickerEntry;
    });
  }, [open, catalog]);

  const matches = useMemo(() => {
    if (!open) return [];
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return baseEntries.filter((entry) => {
      if (modality !== 'all' && entry.model.modality !== modality) return false;
      return tokens.every((token) => entry.haystack.includes(token));
    });
  }, [open, baseEntries, modality, query]);

  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    setQuery('');
    setModality('all');
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  };

  useEffect(() => {
    if (!open) return;
    const selectedIdx = matches.findIndex((entry) => entry.model.id === selectedModel.id);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
  }, [open, selectedModel.id, query, modality, matches.length]);

  useEffect(() => {
    if (!open) return;
    searchInputRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        closeMenu(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenu(true);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const activeOptionId =
    open && activeIndex >= 0 && activeIndex < matches.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  useEffect(() => {
    if (!activeOptionId) return;
    document.getElementById(activeOptionId)?.scrollIntoView({ block: 'nearest' });
  }, [activeOptionId]);

  const commitModel = (modelId: string) => {
    closeMenu(true);
    if (modelId !== selectedModel.id) {
      onSelectModel(modelId);
    }
  };

  return (
    <div
      className={styles.pickerWrap}
      ref={containerRef}
      onBlur={(event) => {
        if (open && !containerRef.current?.contains(event.relatedTarget as Node | null)) {
          closeMenu(false);
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label="Choose generation model"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        data-value={selectedModel.id}
        className={`${styles.pickerTrigger} ${styles.modelTrigger} ${open ? styles.pickerTriggerOpen : ''}`}
        onClick={() => {
          if (open) closeMenu(false);
          else setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className={styles.triggerIcon} aria-hidden="true">
          <ProviderIcon providerId={selectedProviderId} size={16} />
        </span>
        <span className={styles.triggerLabel}>{selectedModel.name}</span>
        <span className={styles.triggerChevron} aria-hidden="true">
          <Icon name="chevron" size={12} />
        </span>
      </button>

      {open && (
        <div className={styles.modelPopover}>
          <div className={styles.popoverSearchBar}>
            <div className={styles.popoverSearchInputWrap}>
              <span className={styles.searchIcon} aria-hidden="true">
                <Icon name="search" size={15} />
              </span>
              <input
                ref={searchInputRef}
                type="search"
                className={styles.popoverSearchInput}
                aria-label="Filter models"
                aria-controls={listboxId}
                aria-activedescendant={activeOptionId}
                value={query}
                placeholder={`Search ${catalog.models.length} models, providers, or tasks…`}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setActiveIndex((current) =>
                      matches.length ? (current + 1) % matches.length : 0,
                    );
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setActiveIndex((current) =>
                      matches.length ? (current - 1 + matches.length) % matches.length : 0,
                    );
                  } else if (event.key === 'Enter' && matches[activeIndex]) {
                    event.preventDefault();
                    commitModel(matches[activeIndex].model.id);
                  }
                }}
              />
              {query && (
                <button
                  type="button"
                  className={styles.clearBtn}
                  aria-label="Clear model filter"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setQuery('');
                    searchInputRef.current?.focus();
                  }}
                >
                  <Icon name="close" size={13} />
                </button>
              )}
            </div>
            <div
              className={styles.modalityPills}
              role="group"
              aria-label="Filter models by modality"
            >
              {MODALITY_FILTERS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={modality === tab.id}
                  className={
                    modality === tab.id
                      ? `${styles.modalityPill} ${styles.modalityPillActive}`
                      : styles.modalityPill
                  }
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setModality(tab.id);
                    setActiveIndex(0);
                    searchInputRef.current?.focus();
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {matches.length > 0 ? (
            <ul
              id={listboxId}
              className={styles.modelList}
              role="listbox"
              aria-label="Generation models"
            >
              {matches.map((entry, index) => {
                const isSelected = entry.model.id === selectedModel.id;
                const isActive = index === activeIndex;
                return (
                  <li
                    key={entry.model.id}
                    id={`${listboxId}-opt-${index}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={isSelected}
                    data-value={entry.model.id}
                    className={`${styles.modelRow} ${isActive ? styles.modelRowActive : ''} ${isSelected ? styles.modelRowSelected : ''}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => commitModel(entry.model.id)}
                  >
                    <span className={modalityBadgeClass(entry.model.modality)}>
                      {entry.model.modality}
                    </span>
                    <span className={styles.modelRowText}>
                      <strong>{entry.model.name}</strong>
                      <small className={styles.providerLine}>
                        <ProviderIcon providerId={entry.providerId} size={13} />
                        <span>
                          {entry.providerName} · <code>{entry.model.id}</code>
                        </span>
                      </small>
                    </span>
                    <span className={styles.modelRowMeta}>
                      {entry.priceLabel && (
                        <span className={styles.modelPrice}>{entry.priceLabel}</span>
                      )}
                      <span className={styles.modelRoutes}>
                        {entry.routeCount} {entry.routeCount === 1 ? 'route' : 'routes'}
                      </span>
                    </span>
                    <span className={styles.checkSlot} aria-hidden="true">
                      {isSelected && <Icon name="check" size={14} />}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={styles.emptyNotice} id={listboxId}>
              No models match “{query.trim()}”. Try ByteDance, Kling, OpenAI, or Google.
            </p>
          )}

          <div className={styles.popoverFooter}>
            <span role="status">
              {matches.length} {matches.length === 1 ? 'model' : 'models'} · Scroll or type to
              filter
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export function PlaygroundOperationSelector({
  operations,
  value,
  labels,
  onChange,
}: {
  operations: readonly Operation[];
  value: Operation;
  labels: Record<Operation, string>;
  onChange: (operation: Operation) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, operations.indexOf(value)));
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxId = useId();
  const operationsKey = operations.join(',');

  useEffect(() => {
    const idx = operationsKey.split(',').indexOf(value);
    if (idx >= 0) setActiveIndex(idx);
  }, [value, operationsKey]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const activeOptionId =
    open && activeIndex >= 0 && activeIndex < operations.length
      ? `${listboxId}-op-${activeIndex}`
      : undefined;

  const commitOperation = (operation: Operation) => {
    setOpen(false);
    triggerRef.current?.focus();
    if (operation !== value) {
      onChange(operation);
    }
  };

  return (
    <div
      className={styles.pickerWrap}
      ref={containerRef}
      onBlur={(event) => {
        if (open && !containerRef.current?.contains(event.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label="Operation"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={activeOptionId}
        data-value={value}
        className={`${styles.pickerTrigger} ${styles.operationTrigger} ${open ? styles.pickerTriggerOpen : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (!open) {
              setOpen(true);
            } else {
              setActiveIndex((current) =>
                operations.length ? (current + 1) % operations.length : 0,
              );
            }
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) {
              setOpen(true);
            } else {
              setActiveIndex((current) =>
                operations.length ? (current - 1 + operations.length) % operations.length : 0,
              );
            }
          } else if (event.key === 'Home' && open) {
            event.preventDefault();
            setActiveIndex(0);
          } else if (event.key === 'End' && open && operations.length) {
            event.preventDefault();
            setActiveIndex(operations.length - 1);
          } else if ((event.key === 'Enter' || event.key === ' ') && open) {
            event.preventDefault();
            const target = operations[activeIndex];
            if (target) commitOperation(target);
          } else if (event.key === 'Tab' && open) {
            setOpen(false);
          }
        }}
      >
        <span className={styles.triggerLabel}>{labels[value] ?? value}</span>
        <span className={styles.triggerChevron} aria-hidden="true">
          <Icon name="chevron" size={12} />
        </span>
      </button>

      {open && (
        <ul
          id={listboxId}
          className={styles.operationPopover}
          role="listbox"
          aria-label="Operation"
        >
          {operations.map((operation, index) => {
            const isSelected = operation === value;
            const isActive = index === activeIndex;
            return (
              <li
                key={operation}
                id={`${listboxId}-op-${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={isSelected}
                data-value={operation}
                className={`${styles.operationRow} ${isActive ? styles.operationRowActive : ''} ${isSelected ? styles.operationRowSelected : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => commitOperation(operation)}
              >
                <span>{labels[operation] ?? operation}</span>
                <span className={styles.checkSlot} aria-hidden="true">
                  {isSelected && <Icon name="check" size={14} />}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
