'use client';

import { useEffect, type ReactNode } from 'react';

export function ToolDetails({ name, children }: { name: string; children: ReactNode }) {
  useEffect(() => {
    const expand = () => {
      if (window.location.hash !== '#' + name) return;
      const target = document.getElementById(name);
      if (target instanceof HTMLDetailsElement) target.open = true;
    };
    expand();
    window.addEventListener('hashchange', expand);
    return () => window.removeEventListener('hashchange', expand);
  }, [name]);
  return <details id={name}>{children}</details>;
}
export function MobileMenu({ children, label }: { children: ReactNode; label: ReactNode }) {
  return (
    <details
      name="docs-menu"
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest('a'))
          event.currentTarget.open = false;
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }
      }}
    >
      <summary>{label}</summary>
      {children}
    </details>
  );
}
