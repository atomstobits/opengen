'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { trackClientEvent } from '../../edition-analytics';
import { Icon } from '../../ui';
import { CONNECT_EVENT, readPress } from './connect-event';
import styles from './guide.module.css';

/** Opens the closed card or block that the address points at. */
function openLinkedDetails() {
  let id = '';
  try {
    id = decodeURIComponent(window.location.hash.slice(1));
  } catch {
    // A link that was cut off after a percent sign points at nothing.
  }
  const target = id ? document.getElementById(id) : null;
  if (!(target instanceof HTMLDetailsElement) || target.open) return;
  target.open = true;
  target.scrollIntoView({ block: 'start' });
}

/** One listener for the page. The buttons themselves stay plain links and copy buttons. */
export function ConnectPresses() {
  useEffect(() => {
    const count = ({ target }: MouseEvent) => {
      const button = target instanceof Element ? target.closest('[data-press]') : null;
      const press = readPress(button?.getAttribute('data-press'));
      if (press) trackClientEvent(CONNECT_EVENT, press);
    };
    openLinkedDetails();
    document.addEventListener('click', count);
    window.addEventListener('hashchange', openLinkedDetails);
    return () => {
      document.removeEventListener('click', count);
      window.removeEventListener('hashchange', openLinkedDetails);
    };
  }, []);
  return null;
}

/** Opens another site and puts the text to paste there on the clipboard. */
export function CopyAndOpen({
  href,
  text,
  label,
  note,
  phoneNote,
  className,
  ...press
}: {
  href: string;
  text: string;
  label: string;
  note?: string;
  phoneNote?: string;
  className: string;
  'data-press': string;
  'data-main-action'?: boolean;
}) {
  /** Null until someone presses it. */
  const [copied, setCopied] = useState<boolean | null>(null);
  const onPhone = copied === null ? phoneNote : undefined;
  const message =
    copied === null ? note : copied ? 'Address copied. Paste it there.' : 'Copy the address below';
  return (
    <span className={styles.press}>
      <a
        {...press}
        className={className}
        href={href}
        target="_blank"
        rel="noopener"
        onClick={() => {
          // Some browsers inside apps have no clipboard at all.
          const copying = navigator.clipboard?.writeText(text) ?? Promise.reject();
          copying.then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        <span className={styles.twoLines}>
          <span>
            {label} <Icon name="external" size={17} />
          </span>
          {note && (
            <small aria-live="polite">
              <span className={onPhone && styles.computerNote}>{message}</span>
              {onPhone && <span className={styles.phoneNote}>{onPhone}</span>}
            </small>
          )}
        </span>
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      {copied === false && (
        <input
          type="text"
          aria-label="Address to copy"
          readOnly
          autoFocus
          value={text}
          onFocus={(event) => event.currentTarget.select()}
          onClick={(event) => event.currentTarget.select()}
        />
      )}
    </span>
  );
}

/** On a phone, keeps the main button within reach once the first one has scrolled away. */
export function StickyBar({ children }: { children: ReactNode }) {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const button = document.querySelector('[data-main-action]');
    if (!button || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      if (entry) setPast(!entry.isIntersecting && entry.boundingClientRect.bottom <= 0);
    });
    observer.observe(button);
    return () => observer.disconnect();
  }, []);
  if (!past) return null;
  return (
    <div className={styles.stickyBar} role="group" aria-label="Get started">
      {children}
    </div>
  );
}
