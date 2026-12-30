'use client';

import { memo, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { getModelProvider, getSeriesForModel } from '@media-router/catalog';
import {
  isRetired,
  operationLabels,
  audioSearchTerms,
  lifecycleLabel,
  sortOperations,
  type Catalog,
  type Model,
  type Operation,
} from '@media-router/contracts';
import { LifecycleNotice } from './audio-capabilities';
import { ProviderIcon } from './brand-icons';
import { replacementLinks } from './model-replacements';

import { Icon } from './ui';
import styles from './playground-selectors.module.css';

type ModalityFilter = Model['modality'];

interface PickerEntry {
  model: Model;
  providerId: string;
  operations: Operation[];
  haystack: string;
}

const MODALITY_FILTERS: { id: ModalityFilter; label: string }[] = [
  { id: 'video', label: 'Video' },
  { id: 'image', label: 'Image' },
  { id: 'audio', label: 'Audio' },
  { id: '3d', label: '3D' },
  { id: 'world', label: 'World' },
];

const catalogPickerEntriesCache = new WeakMap<Catalog, PickerEntry[]>();

function getCatalogPickerEntries(catalog: Catalog): PickerEntry[] {
  const cached = catalogPickerEntriesCache.get(catalog);
  if (cached) return cached;
  const supported = new Map<string, Operation[]>();
  for (const route of catalog.routes) {
    if (route.status === 'retired') continue;
    const operations = supported.get(route.modelId) ?? [];
    operations.push(...route.operations);
    supported.set(route.modelId, operations);
  }
  const entries = catalog.models
    .map((model) => {
      const series = getSeriesForModel(model.id);
      const provider = series ? getModelProvider(series.providerId) : undefined;
      const operations = sortOperations(supported.get(model.id) ?? []);
      const haystack = [
        model.name,
        model.id,
        model.creator,
        model.modality,
        model.description,
        series?.name,
        provider?.name,
        ...model.aliases,
        ...(model.audioCapabilities ?? []).flatMap(audioSearchTerms),
        model.lifecycle?.status,
        ...operations,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return {
        model,
        providerId: series?.providerId ?? model.id.split('/')[0] ?? '',
        operations,
        haystack,
      } satisfies PickerEntry;
    })
    .filter((entry) => entry.operations.length > 0);
  catalogPickerEntriesCache.set(catalog, entries);
  return entries;
}

function shouldAutoFocusSearch(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(pointer: fine)').matches;
}

function filterPickerEntries(
  entries: readonly PickerEntry[],
  modality: ModalityFilter,
  rawQuery: string,
  selectedModelId: string,
): PickerEntry[] {
  const tokens = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return entries
    .filter((entry) => {
      // A model can close while the page is open.
      if (isRetired(entry.model) || entry.model.modality !== modality) return false;
      return tokens.every((token) => entry.haystack.includes(token));
    })
    .sort(
      (a, b) => Number(b.model.id === selectedModelId) - Number(a.model.id === selectedModelId),
    );
}

type SelectorProps = {
  catalog: Catalog;
  selectedModel: Model;
  onSelectModel: (modelId: string) => void;
};

export const PlaygroundModelSelector = memo(function PlaygroundModelSelector(props: SelectorProps) {
  return (
    <>
      <ModelPicker {...props} />
      <LifecycleNotice
        model={props.selectedModel}
        replacements={replacementLinks(props.selectedModel, 'playground')}
      />
    </>
  );
});

function ModelPicker({ catalog, selectedModel, onSelectModel }: SelectorProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [modality, setModality] = useState<ModalityFilter>(selectedModel.modality);
  const [activeIndex, setActiveIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listboxId = useId();

  const selectedSeries = getSeriesForModel(selectedModel.id);
  const selectedProviderId = selectedSeries?.providerId ?? selectedModel.id.split('/')[0] ?? '';

  const baseEntries = useMemo(() => getCatalogPickerEntries(catalog), [catalog]);

  const deferredQuery = useDeferredValue(query);
  const deferredModality = useDeferredValue(modality);
  const matches = useMemo(() => {
    if (!open) return [];
    return filterPickerEntries(baseEntries, deferredModality, deferredQuery, selectedModel.id);
  }, [open, baseEntries, deferredModality, deferredQuery, selectedModel.id]);

  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    setQuery('');
    setModality(selectedModel.modality);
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
    if (shouldAutoFocusSearch()) {
      searchInputRef.current?.focus({ preventScroll: true });
    }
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
    // Scroll the list, never the surrounding page under a pointer.
    const option = document.getElementById(activeOptionId);
    const list = option?.parentElement;
    if (!option || !list) return;
    const rect = option.getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    if (rect.top < viewport.top) list.scrollTop -= viewport.top - rect.top;
    else if (rect.bottom > viewport.bottom) list.scrollTop += rect.bottom - viewport.bottom;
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
        if (
          open &&
          event.relatedTarget &&
          !containerRef.current?.contains(event.relatedTarget as Node)
        ) {
          closeMenu(false);
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label="Choose generation model"
        data-early-click="open"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        data-value={selectedModel.id}
        className={`${styles.pickerTrigger} ${styles.modelTrigger} ${open ? styles.pickerTriggerOpen : ''}`}
        onClick={() => {
          if (open) closeMenu(false);
          else {
            setActiveIndex(0);
            setOpen(true);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className={styles.prefix}>Model</span>
        <span className={styles.triggerIcon} aria-hidden="true">
          <ProviderIcon providerId={selectedProviderId} size={21} />
        </span>
        <span className={styles.triggerLabel}>{selectedModel.name}</span>
        <span className={styles.kind}>
          {selectedModel.modality === '3d'
            ? '3D'
            : selectedModel.modality === 'world'
              ? 'World'
              : selectedModel.modality}
        </span>
        <span className={styles.triggerChevron} aria-hidden="true">
          <Icon name="chevron" size={12} />
        </span>
      </button>

      {open && (
        <div className={styles.modelPopover}>
          <div className={styles.popoverSearchBar}>
            {' '}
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
                    setQuery('');
                    setModality(tab.id);
                    setActiveIndex(0);
                    if (shouldAutoFocusSearch()) {
                      searchInputRef.current?.focus({ preventScroll: true });
                    }
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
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
                placeholder={`Search ${modality} models…`}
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
                  } else if (event.key === 'Enter') {
                    const isSynced = query === deferredQuery && modality === deferredModality;
                    const liveMatches = isSynced
                      ? matches
                      : filterPickerEntries(baseEntries, modality, query, selectedModel.id);
                    const target = isSynced ? liveMatches[activeIndex] : liveMatches[0];
                    if (target) {
                      event.preventDefault();
                      commitModel(target.model.id);
                    }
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
                    <ProviderIcon providerId={entry.providerId} size={21} />
                    <span className={styles.modelRowText}>
                      <strong>{entry.model.name}</strong>
                      {entry.model.lifecycle && (
                        <small className={styles.lifecycle}>
                          {lifecycleLabel(entry.model.lifecycle)}
                        </small>
                      )}
                      <small>{entry.operations.map((op) => operationLabels[op]).join(' · ')}</small>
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
        </div>
      )}
    </div>
  );
}
