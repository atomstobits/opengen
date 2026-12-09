import type { Metadata } from 'next';
import { Footer, SiteHeader } from './ui';
import styles from './about/company-page.module.css';

export const metadata: Metadata = {
  title: 'Page Not Found | OpenGen',
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className={`${styles.page} page-width`}>
        <header className={styles.hero}>
          <span className="eyebrow">404 · PAGE NOT FOUND</span>
          <h1>Page not found</h1>
          <p className={styles.lead}>
            The page you requested does not exist or may have moved to a canonical model series or
            documentation route.
          </p>
          <div className={styles.actions}>
            <a className="button button-dark" href="/">
              Back to home
            </a>
            <a className="button button-outline" href="/models">
              Model catalog
            </a>
            <a className="button button-outline" href="/providers">
              Providers
            </a>
            <a className="button button-outline" href="/docs">
              Documentation
            </a>
          </div>
        </header>
      </main>
      <Footer />
    </>
  );
}
