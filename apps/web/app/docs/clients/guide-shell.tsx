import type { ReactNode } from 'react';
import { Footer, SiteHeader } from '../../ui';
import { AssistantTabs } from './assistant-tabs';
import { ConnectPresses, StickyBar } from './connect-press';
import styles from './guide.module.css';

/** A setup guide has one job, so it drops the docs menus. The docs links are at the end instead. */
export function GuideShell({
  current,
  stickyAction,
  children,
}: {
  current?: { slug: string; name: string };
  stickyAction?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <SiteHeader active="docs" />
      <AssistantTabs current={current} />
      <main className={`page-width ${styles.page}`}>{children}</main>
      <ConnectPresses />
      {stickyAction && <StickyBar>{stickyAction}</StickyBar>}
      <Footer />
    </>
  );
}
