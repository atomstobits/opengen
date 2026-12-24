'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../ui';
import { MobileMenu } from './disclosures';
import styles from './docs-shell.module.css';

export type SectionLink = readonly [id: string, title: string, level?: 2 | 3];

export function PageOutline({
  entries,
  children,
}: {
  entries: readonly SectionLink[];
  children: ReactNode;
}) {
  const [current, setCurrent] = useState<string>();
  const rail = useRef<HTMLElement>(null);
  const compact = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const main = rail.current?.closest('div')?.querySelector('main');
    let frame = 0;
    function update() {
      frame = 0;
      const threshold = (compact.current?.offsetHeight ?? 0) + 64;
      let active: string | undefined;
      // Look up targets at read time. The API explorer adds and removes
      // endpoint groups while filtering, and code tabs change section heights.
      for (const [id] of entries) {
        const target = document.getElementById(id);
        if (!target || !target.getClientRects().length) continue;
        const top = target.getBoundingClientRect().top;
        if (top <= threshold || (!active && top < window.innerHeight * 0.74)) active = id;
      }
      setCurrent(active);
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    const observer = new ResizeObserver(schedule);
    if (main) observer.observe(main);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('hashchange', schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('hashchange', schedule);
    };
  }, [entries]);

  useEffect(() => {
    const container = rail.current;
    const link = container?.querySelector<HTMLElement>('a[aria-current="location"]');
    if (!container || !link || !container.clientHeight) return;
    // Keep the active heading visible without scrolling the article.
    const top = link.offsetTop;
    const bottom = top + link.offsetHeight;
    if (top < container.scrollTop) container.scrollTop = top;
    else if (bottom > container.scrollTop + container.clientHeight)
      container.scrollTop = bottom - container.clientHeight;
  }, [current]);

  const label = entries.find(([id]) => id === current)?.[1] ?? entries[0]?.[1];
  const links = (
    <nav aria-label="On this page" className={styles.sections}>
      {entries.map(([id, title, level]) => (
        <a
          key={id}
          aria-current={current === id ? 'location' : undefined}
          data-level={level}
          href={'#' + id}
        >
          {title}
        </a>
      ))}
    </nav>
  );

  return (
    <>
      <div ref={compact} className={styles.mobileNav}>
        {children}
        {entries.length > 0 && (
          <MobileMenu
            label={
              <>
                <span className={styles.sectionLabel}>
                  On this page
                  <span>{label ?? '\u00A0'}</span>
                </span>
                <Icon name="chevron" size={14} />
              </>
            }
          >
            <div className={styles.drawer}>{links}</div>
          </MobileMenu>
        )}
      </div>
      <aside className={styles.outline} ref={rail} aria-label="Page sections">
        <div className={styles.outlineTitle}>On this page</div>
        {links}
      </aside>
    </>
  );
}
