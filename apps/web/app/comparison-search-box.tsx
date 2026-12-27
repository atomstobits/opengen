'use client';

import {
  memo,
  useDeferredValue,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { ModelIcon } from './brand-icons';
import { searchModels } from './comparison-search';
import type { ComparisonModel, SearchResult } from './home-price-data';
import { Icon } from './ui';
import styles from './home-price-comparison.module.css';

function modalityLabel(modality: 'all' | SearchResult['modality']): string {
  switch (modality) {
    case '3d':
      return '3D';
    case 'world':
      return 'World';
    case 'video':
      return 'Video';
    case 'image':
      return 'Image';
    case 'audio':
      return 'Audio';
    default:
      return 'All';
  }
}

export const ComparisonSearchBox = memo(function ComparisonSearchBox({
  directory,
  selectedId,
  onSelect,
}: {
  directory: SearchResult[];
  selectedId: string;
  onSelect: (model: ComparisonModel) => void;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | SearchResult['modality']>('all');
  const filteredDirectory = useMemo(
    () => (filter === 'all' ? directory : directory.filter((m) => m.modality === filter)),
    [directory, filter],
  );
  const matches = useMemo(
    () => (open ? searchModels(filteredDirectory, deferredQuery) : []),
    [open, filteredDirectory, deferredQuery],
  );
  const highlighted = matches[active];

  function close() {
    setOpen(false);
    setFilter('all');
    setQuery('');
    setActive(0);
  }
  function select(item: SearchResult, fromKeyboard = false) {
    if (!('presets' in item)) {
      window.location.assign(item.href);
      return;
    }
    close();
    if (!fromKeyboard) input.current?.blur();
    if (item.id !== selectedId) onSelect(item);
  }
  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      if (highlighted && query === deferredQuery) select(highlighted, true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (!open || !matches.length) return;
      const next = (active + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length;
      setActive(next);
      const menu = list.current!;
      const row = menu.children[next] as HTMLElement;
      if (row.offsetTop < menu.scrollTop) menu.scrollTop = row.offsetTop;
      else if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight)
        menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight;
    }
  }

  return (
    <div
      className={styles.search}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open && e.target !== input.current) {
          input.current?.focus({ preventScroll: true });
          close();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close();
      }}
    >
      <Icon name="search" size={18} />
      <input
        ref={input}
        type="search"
        placeholder={`Search all ${directory.length} models`}
        value={query}
        aria-label="Search all models"
        maxLength={128}
        autoComplete="off"
        spellCheck={false}
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={highlighted ? listId + '-' + active : undefined}
        onKeyDown={handleKey}
        onFocus={(event) => {
          // The hero can leave the field at the bottom of the first screen; defer
          // scrollIntoView to the next frame so focus does not force a synchronous layout flush.
          const container = event.currentTarget.parentElement;
          setOpen(true);
          if (container) {
            requestAnimationFrame(() => {
              container.scrollIntoView({
                block: 'nearest',
                behavior: 'instant',
              });
            });
          }
        }}
        onClick={() => setOpen(true)}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
          setOpen(true);
          if (list.current) list.current.scrollTop = 0;
        }}
      />
      {query && (
        <button
          type="button"
          aria-label="Clear search"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setQuery('');
            setActive(0);
            input.current?.focus();
            if (list.current) list.current.scrollTop = 0;
          }}
        >
          <Icon name="close" size={16} />
        </button>
      )}
      {open && (
        <div className={styles.suggestions} onMouseDown={(e) => e.preventDefault()}>
          <div
            className={styles.searchFilters}
            data-filtered={filter !== 'all'}
            role="group"
            aria-label="Filter search results"
          >
            {(['all', 'video', 'image', 'audio', '3d', 'world'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={filter === kind}
                onClick={() => {
                  setFilter(kind);
                  setActive(0);
                  if (list.current) list.current.scrollTop = 0;
                  input.current?.focus({ preventScroll: true });
                }}
              >
                {modalityLabel(kind)}
              </button>
            ))}
          </div>
          <div className={styles.searchStatus} role="status">
            {query.trim()
              ? matches.length + (matches.length === 1 ? ' match' : ' matches')
              : 'All models'}
            <span>Video · Image · Audio · 3D · World</span>
          </div>
          <div role="listbox" aria-label="Search results" id={listId} ref={list}>
            {matches.map((item, i) => {
              const comparable = 'presets' in item;
              return (
                <div
                  role="option"
                  key={item.id}
                  id={listId + '-' + i}
                  aria-selected={item.id === selectedId}
                  data-active={active === i}
                  onClick={() => select(item)}
                  onPointerMove={(event) => {
                    if (event.pointerType === 'mouse') setActive(i);
                  }}
                >
                  <ModelIcon modelId={item.id} size={21} />
                  <span>
                    <strong>{item.name}</strong>
                    <small>
                      {item.creator}
                      {item.lifecycleLabel && ` · ${item.lifecycleLabel}`}
                    </small>
                  </span>
                  <span className={styles.kind}>{modalityLabel(item.modality)}</span>
                  {comparable ? (
                    item.id === selectedId ? (
                      <Icon name="check" size={16} />
                    ) : (
                      <Icon name="arrow" size={15} />
                    )
                  ) : (
                    <span className={styles.detailOnly}>
                      Model page <Icon name="external" size={12} />
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          {!matches.length && <p>No matching models. Try a model name, ID or creator.</p>}
        </div>
      )}
    </div>
  );
});
