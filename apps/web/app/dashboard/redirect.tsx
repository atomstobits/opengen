'use client';

import { useEffect } from 'react';
import { Footer, SiteHeader } from '../ui';

const LEGACY_HASH_TARGETS: Record<string, string> = {
  start: '/app',
  activity: '/app/activity',
  generations: '/app/activity',
  ledger: '/app/activity#ledger',
  keys: '/app/keys',
  policies: '/app/keys',
  providers: '/app/providers',
  connections: '/app/providers',
  settings: '/app/providers',
  apps: '/app/apps',
  workspaces: '/app/workspaces',
  team: '/app/workspaces',
  members: '/app/members',
  billing: '/billing',
};

export function DashboardRedirect() {
  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, '');
    const target = Object.hasOwn(LEGACY_HASH_TARGETS, hash) ? LEGACY_HASH_TARGETS[hash]! : '/app';
    window.location.replace(target);
  }, []);

  return (
    <>
      <SiteHeader active="dashboard" />
      <main className="workspace-page page-width account-page">
        <p role="status" aria-live="polite" className="detail-note">
          Opening your dashboard… <a href="/app">Continue to Dashboard →</a>
        </p>
      </main>
      <Footer />
    </>
  );
}
