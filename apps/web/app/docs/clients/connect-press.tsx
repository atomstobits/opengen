'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { trackClientEvent } from '../../edition-analytics';
import { Icon } from '../../ui';
import { CONNECT_EVENT, readPress } from './connect-event';
import styles from './guide.module.css';

/** Opens the closed card or block that the address points at. */
function openLinkedDetails() {
  const id = decodeURIComponent(window.location.hash.slice(1));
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
  className,
  ...press
}: {
  href: string;
  text: string;
  label: string;
  note?: string;
  className: string;
  'data-press': string;
  'data-main-action'?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <a
      {...press}
      className={className}
      href={href}
      target="_blank"
      rel="noopener"
      onClick={() => {
        // The address can still be copied with its own button when a browser says no.
        void navigator.clipboard
          ?.writeText(text)
          .then(() => setCopied(true))
          .catch(() => {});
      }}
    >
      <span className={styles.twoLines}>
        <span>
          {label} <Icon name="external" size={17} />
        </span>
        {note && (
          <small aria-live="polite">{copied ? 'Address copied. Paste it there.' : note}</small>
        )}
      </span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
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
