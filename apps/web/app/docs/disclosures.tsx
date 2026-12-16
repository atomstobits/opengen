'use client';

import { type ReactNode } from 'react';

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
