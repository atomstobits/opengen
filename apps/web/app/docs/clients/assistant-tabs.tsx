'use client';

import { useEffect, useRef } from 'react';
import { AgentIcon } from '../../brand-icons';
import { AppLink } from '../../ui';
import styles from './guide.module.css';

const tabs = [
  ['claude', 'Claude'],
  ['chatgpt', 'ChatGPT'],
  ['claude-code', 'Claude Code'],
  ['codex', 'Codex'],
  ['cursor', 'Cursor'],
] as const;

/** A row of links to the guides. On a phone the row scrolls by itself, and the page stays still. */
export function AssistantTabs({ current }: { current?: { slug: string; name: string } }) {
  const row = useRef<HTMLUListElement>(null);
  const slug = current?.slug;

  useEffect(() => {
    const list = row.current;
    const link = list?.querySelector('[aria-current]');
    if (!list || !link) return;
    // In the middle where there is room, so the ones beside it show. The browser stops at the ends.
    const box = link.getBoundingClientRect();
    const frame = list.getBoundingClientRect();
    list.scrollLeft += box.left - frame.left - (frame.width - box.width) / 2;
  }, [slug]);

  const known = tabs.some(([tab]) => tab === slug);
  const shown = current && !known ? [...tabs, [current.slug, current.name] as const] : tabs;
  return (
    <nav className={styles.tabs} aria-label="Assistants">
      <ul ref={row}>
        {shown.map(([tab, name]) => (
          <li key={tab}>
            <AppLink
              href={`/docs/clients/${tab}`}
              prefetch={false}
              aria-current={tab === slug ? 'page' : undefined}
            >
              <AgentIcon slug={tab} size={18} />
              {name}
            </AppLink>
          </li>
        ))}
        <li>
          <AppLink
            href="/docs/clients"
            prefetch={false}
            aria-current={current ? undefined : 'page'}
          >
            All apps
          </AppLink>
        </li>
      </ul>
    </nav>
  );
}
