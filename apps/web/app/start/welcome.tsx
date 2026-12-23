'use client';
import { useEffect, useState } from 'react';
import { withCampaignTags } from '../login-href';
import { SiteHeader, Footer } from '../ui';
import styles from '../onboarding/onboarding.module.css';

export function Welcome() {
  const [status, setStatus] = useState<'checking' | 'error'>('checking');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setStatus('checking');

    fetch('/api/session', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('unavailable');
        const body = await response.json();
        const session = body.data ?? body;
        if (!active) return;
        if (session?.authenticated) {
          window.location.replace('/app');
          return;
        }
        window.location.replace(
          session?.oidcEnabled ? withCampaignTags('/auth/login', window.location.search) : '/app',
        );
      })
      .catch((cause) => {
        if (!active || (cause instanceof Error && cause.name === 'AbortError')) return;
        setStatus('error');
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [retry]);

  return (
    <>
      <SiteHeader />
      <main className={`page-width ${styles.start}`}>
        {status === 'checking' ? (
          <p role="status" aria-live="polite">
            Taking you to sign in…
          </p>
        ) : (
          <section aria-label="OpenGen account">
            <h1>Sign in to OpenGen</h1>
            <p role="alert">Sign-in is temporarily unavailable while the gateway is unreachable.</p>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.primary}
                onClick={() => setRetry((value) => value + 1)}
              >
                Try again
              </button>
              <a
                className={styles.quiet}
                href={withCampaignTags('/auth/login', window.location.search)}
                rel="nofollow"
              >
                Continue to sign in →
              </a>
              <a className={styles.quiet} href="/app">
                Open workspace →
              </a>
            </div>
          </section>
        )}
      </main>
      <Footer />
    </>
  );
}
