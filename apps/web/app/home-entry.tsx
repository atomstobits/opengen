'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { HomeAgentCopy } from './agent-setup';
import { useHeaderSession } from './header-session';
import { Footer, SiteHeader } from './ui';

type DashboardComponent = (typeof import('./dashboard/workspace'))['Dashboard'];

function DashboardLoadingShell() {
  return (
    <>
      <SiteHeader active="dashboard" />
      <main className="workspace-page page-width account-page">
        <p role="status" aria-live="polite" className="detail-note">
          Loading your dashboard…
        </p>
      </main>
      <Footer />
    </>
  );
}

/**
 * Serves the workspace Dashboard directly on `/` once authenticated (matching
 * fal / Replicate home behavior), while always preserving the server-rendered
 * public marketing home for SSR, crawlers, and signed-out visitors.
 *
 * The Dashboard module and its CSS are loaded lazily on the client only after
 * an authenticated session is confirmed, avoiding render-blocking dashboard CSS
 * and unused JavaScript for signed-out visitors and search crawlers on `/`.
 */
export function HomeEntry({ children }: { children: ReactNode }) {
  const { session, checkingAuthority } = useHeaderSession();
  const signedIn = Boolean(session?.authenticated && !checkingAuthority);
  const [loadedDashboard, setLoadedDashboard] = useState<{ Component: DashboardComponent } | null>(
    null,
  );
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!signedIn || loadedDashboard || loadFailed) return;
    let active = true;
    void import('./dashboard/workspace')
      .then((mod) => {
        if (active) setLoadedDashboard({ Component: mod.Dashboard });
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [signedIn, loadedDashboard, loadFailed]);

  if (signedIn) {
    if (loadFailed) {
      return (
        <>
          <SiteHeader active="dashboard" />
          <main className="workspace-page page-width account-page">
            <p role="alert" className="detail-note">
              Could not load your dashboard.{' '}
              <a className="text-link" href="/app">
                Open workspace directly
              </a>
            </p>
          </main>
          <Footer />
        </>
      );
    }
    if (!loadedDashboard) return <DashboardLoadingShell />;
    const Dashboard = loadedDashboard.Component;
    return <Dashboard appMode initialView="start" />;
  }

  if (checkingAuthority) {
    return <DashboardLoadingShell />;
  }

  return <HomeAgentCopy>{children}</HomeAgentCopy>;
}
