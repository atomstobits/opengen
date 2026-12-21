import type { Metadata } from 'next';
import { Footer, SiteHeader } from './ui';
import { RecoveryActions } from './not-found-actions';
import styles from './not-found.module.css';

export const metadata: Metadata = {
  title: 'Page Not Found | OpenGen',
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className={styles.page}>
        <span className="eyebrow">404 · PAGE NOT FOUND</span>
        <h1>Page not found</h1>
        <p>
          This link may be incomplete. If you came here to remix a video, open Reverse Video with
          your AI agent.
        </p>
        <div className={styles.actions}>
          <a className="button button-outline" href="/skills/reverse-video">
            Open Reverse Video <span aria-hidden="true">→</span>
          </a>
          <RecoveryActions />
        </div>
        <nav className={styles.links} aria-label="Explore OpenGen">
          <a href="/">Home</a>
          <a href="/skills">Skills</a>
          <a href="/playground">Playground</a>
          <a href="/models">Model catalog</a>
          <a href="/providers">Providers</a>
          <a href="/docs">Documentation</a>
        </nav>
      </main>
      <Footer />
    </>
  );
}
