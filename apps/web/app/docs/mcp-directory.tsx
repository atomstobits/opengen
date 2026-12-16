'use client';

import { useEffect, useState, useRef, type ReactNode } from 'react';
import { Icon, CopyButton } from '../ui';
import styles from './mcp-directory.module.css';

export interface ToolEntry {
  name: string;
  task: string;
  access: string;
  keywords: string;
  content: ReactNode;
}

export function McpDirectory({ entries }: { entries: ToolEntry[] }) {
  const [hydrated, setHydrated] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState('estimate_cost');
  const list = useRef<HTMLDivElement>(null);
  const directory = useRef<HTMLElement>(null);
  const matches = entries.filter(
    (t) =>
      (!filter || t.access === filter) &&
      query
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .every((word) => t.keywords.includes(word)),
  );
  const active = matches.find((t) => t.name === selected) ?? matches[0];

  useEffect(() => {
    setHydrated(true);
    const follow = () => {
      const name = window.location.hash.slice(1);
      if (!entries.some((t) => t.name === name)) {
        if (!name) setSelected('estimate_cost');
        return;
      }
      setQuery('');
      setFilter('');
      setSelected(name);
      requestAnimationFrame(() => {
        const row = list.current?.querySelector<HTMLElement>('[aria-current="true"]');
        if (row && list.current)
          list.current.scrollTop =
            row.offsetTop - list.current.clientHeight / 2 + row.offsetHeight / 2;
        document.getElementById(name)?.scrollIntoView({ block: 'nearest' });
      });
    };
    follow();
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, [entries]);

  function clearFragment() {
    if (entries.some((t) => '#' + t.name === window.location.hash))
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    if (list.current) list.current.scrollTop = 0;
  }
  return (
    <section
      className={styles.directory}
      ref={directory}
      id="tools"
      data-hydrated={hydrated}
      aria-label="MCP tool directory"
    >
      <div className={styles.toolbar}>
        <label className={styles.search}>
          <Icon name="search" size={17} />
          <input
            value={query}
            type="search"
            aria-label="Search MCP tools"
            placeholder="Search tools, tasks or arguments"
            onChange={(e) => {
              clearFragment();
              setQuery(e.target.value);
            }}
          />
        </label>
        <select
          aria-label="Filter by access"
          value={filter}
          onChange={(e) => {
            clearFragment();
            setFilter(e.target.value);
          }}
        >
          <option value="">All access levels</option>
          {Array.from(new Set(entries.map((t) => t.access))).map((access) => (
            <option key={access}>{access}</option>
          ))}
        </select>
        <span role="status">
          {matches.length} {matches.length === 1 ? 'tool' : 'tools'}
        </span>
      </div>
      {!active ? (
        <div className={styles.empty}>
          No matching tools.{' '}
          <button
            type="button"
            onClick={() => {
              setFilter('');
              setQuery('');
            }}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className={styles.browser}>
          <div ref={list} className={styles.list} role="navigation" aria-label="MCP tools">
            {matches.map((t) => (
              <a
                key={t.name}
                href={'#' + t.name}
                aria-current={active.name === t.name ? 'true' : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.button !== 0) return;
                  e.preventDefault();
                  if (location.hash !== '#' + t.name)
                    window.history.pushState(null, '', '#' + t.name);
                  setSelected(t.name);
                  if (directory.current && directory.current.clientWidth < 700)
                    requestAnimationFrame(() =>
                      document.getElementById(t.name)?.scrollIntoView({ block: 'start' }),
                    );
                }}
              >
                <span>{t.task}</span>
                <span className={styles.badge} data-access={t.access}>
                  {t.access}
                </span>
                <code>{t.name}</code>
              </a>
            ))}
          </div>
          <div className={styles.viewer}>
            {entries.map((t) => (
              <article
                className={styles.panel}
                tabIndex={-1}
                key={t.name}
                id={t.name}
                data-active={active.name === t.name}
                aria-label={t.name}
              >
                <div className={styles.title}>
                  <h2>{t.name}</h2>
                  <CopyButton label="Copy name" text={t.name} />
                </div>
                {t.content}
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
