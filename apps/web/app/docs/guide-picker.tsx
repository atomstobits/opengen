'use client';
import { useState, useEffect } from 'react';
import { operationLabel } from '@media-router/contracts/route-helpers';
import type { Operation } from '@media-router/contracts';
import { ModelSelect } from '../price-controls';
import { McpIcon, ModelIcon } from '../brand-icons';
import { Icon } from '../ui';
import { playgroundHref } from '../links';
import styles from './resources.module.css';

interface Option {
  id: string;
  name: string;
  href: string;
}
export function GuidePicker({ operation, models }: { operation: Operation; models: Option[] }) {
  const [id, setId] = useState<string>();
  useEffect(() => {
    const restore = () =>
      setId(new URLSearchParams(window.location.search).get('model') ?? undefined);
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  const model = models.find((m) => m.id === id) ?? models[0];
  if (!model) return null;
  function choose(option: Option) {
    const url = new URL(window.location.href);
    url.searchParams.set('model', option.id);
    window.history.replaceState(null, '', url);
    setId(option.id);
  }
  return (
    <section className={styles.guide} aria-label="Choose an exact model">
      <div className={styles.line}>
        <div className={styles.picker}>
          <ModelSelect model={model} options={models} onChange={choose} />
        </div>
        <span className={styles.badge}>{operationLabel(operation)}</span>
        <a className={styles.cta} href={model.href.split('#')[0] + '#connect'}>
          <McpIcon size={16} /> MCP &amp; API <Icon name="arrow" size={16} />
        </a>
      </div>
      <div className={styles.line}>
        <code>{model.id}</code>
        <a href={playgroundHref(model.id, undefined, operation)}>Playground ↗</a>
        <a href="#supported-models">All {models.length} models ↓</a>
      </div>
    </section>
  );
}
export function ModelDirectory({ options }: { options: Option[] }) {
  const [query, setQuery] = useState('');
  const visible = options.filter((m) =>
    (m.name + ' ' + m.id).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <section className={styles.guide} aria-label="Browse catalog">
      <input
        type="search"
        placeholder={`Search ${options.length} exact models…`}
        aria-label="Filter models"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className={styles.models}>
        {visible.map((m) => (
          <a key={m.id} href={m.href}>
            <ModelIcon modelId={m.id} size={17} />
            <span>
              {m.name}
              <small>{m.id}</small>
            </span>
          </a>
        ))}
        {!visible.length && <p role="status">No matching models. Try another name or ID.</p>}
      </div>
    </section>
  );
}
