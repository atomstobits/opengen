'use client';

import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import type { CodeTabItem } from '@media-router/docs';
import { usePublicOrigin } from '../public-origin';
import { CopyButton } from '../ui';
import styles from './code-tabs.module.css';

const STORAGE_KEY = 'opengen_docs_lang';
const SYNC_EVENT = 'opengen-docs-lang-change';

function normalizeLabel(label: string): string {
  return label.trim().toLowerCase();
}

function findMatchingIndex(tabs: readonly CodeTabItem[], savedLabel: string | null): number {
  if (!savedLabel) return 0;
  const target = normalizeLabel(savedLabel);
  const index = tabs.findIndex((tab) => normalizeLabel(tab.label) === target);
  return index >= 0 ? index : 0;
}

export function CodeTabs({
  tabs,
  ariaLabel = 'Code examples',
  onActiveLabelChange,
}: {
  tabs: readonly CodeTabItem[];
  ariaLabel?: string;
  onActiveLabelChange?: (label: string) => void;
}) {
  const baseId = useId();
  const origin = usePublicOrigin();
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        setSelectedIndex(findMatchingIndex(tabs, saved));
      }
    } catch {
      // Ignore storage access errors in restricted browsing contexts.
    }

    const onSync = (event: Event) => {
      const custom = event as CustomEvent<string>;
      if (typeof custom.detail === 'string') {
        setSelectedIndex(findMatchingIndex(tabs, custom.detail));
      }
    };
    window.addEventListener(SYNC_EVENT, onSync);
    return () => window.removeEventListener(SYNC_EVENT, onSync);
  }, [tabs]);

  const safeIndex = selectedIndex >= 0 && selectedIndex < tabs.length ? selectedIndex : 0;
  const activeTab = tabs[safeIndex];
  useEffect(() => {
    if (activeTab) onActiveLabelChange?.(activeTab.label);
  }, [activeTab, onActiveLabelChange]);
  if (!activeTab) return null;
  const cleanOrigin = origin.replace(/\/$/, '');
  const resolveCode = (code: string) => code.replaceAll('{{ORIGIN}}', cleanOrigin);
  const activeCode = resolveCode(activeTab.code);

  function selectTab(index: number) {
    const chosen = tabs[index];
    if (!chosen) return;
    setSelectedIndex(index);
    try {
      window.localStorage.setItem(STORAGE_KEY, chosen.label);
    } catch {
      // Ignore storage write errors.
    }
    window.dispatchEvent(new CustomEvent<string>(SYNC_EVENT, { detail: chosen.label }));
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    else return;
    event.preventDefault();
    selectTab(nextIndex);
    document.getElementById(`${baseId}-tab-${nextIndex}`)?.focus();
  }

  return (
    <div className={styles.wrapper} data-testid="docs-code-tabs">
      <div className={styles.header}>
        <div className={styles.tabList} role="tablist" aria-label={ariaLabel} data-early-click>
          {tabs.map((tab, index) => (
            <button
              key={`${tab.label}-${index}`}
              id={`${baseId}-tab-${index}`}
              type="button"
              role="tab"
              className={styles.tab}
              aria-selected={index === safeIndex}
              aria-controls={`${baseId}-panel-${index}`}
              tabIndex={index === safeIndex ? 0 : -1}
              onClick={() => selectTab(index)}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <CopyButton text={activeCode} label="Copy" />
      </div>
      <div
        id={`${baseId}-panel-${safeIndex}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${safeIndex}`}
        className={styles.panel}
      >
        <pre className={styles.pre} tabIndex={0} aria-label={`${activeTab.label} code example`}>
          <code data-language={activeTab.language}>{activeCode}</code>
        </pre>
      </div>
      {tabs.length > 1 && (
        <noscript>
          <div className={styles.noscriptList}>
            {tabs.slice(1).map((tab, index) => (
              <details key={`${tab.label}-noscript-${index}`} className={styles.noscriptItem}>
                <summary>{tab.label} example</summary>
                <pre className={styles.pre}>
                  <code data-language={tab.language}>{resolveCode(tab.code)}</code>
                </pre>
              </details>
            ))}
          </div>
        </noscript>
      )}
    </div>
  );
}
