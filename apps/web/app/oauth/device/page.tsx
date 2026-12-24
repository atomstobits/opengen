import { readUserCode } from '@media-router/contracts';
import { pageMetadata } from '../../seo';
import styles from '../consent/consent.module.css';
import { DeviceCode } from './device-code';

export const metadata = pageMetadata({
  title: 'Connect a device | OpenGen',
  description: 'Sign in to the OpenGen command-line tool from another device.',
  path: '/oauth/device',
  noindex: true,
});

const answers = {
  approved: {
    title: 'Connected.',
    text: 'Your command-line tool can now use the workspace you chose.',
    next: 'Go back to your terminal or agent. If it is waiting, it continues by itself in a few seconds.',
  },
  denied: {
    title: 'Not connected.',
    text: 'You refused this sign-in. Nothing can use your workspace because of it.',
    next: 'You can close this page. To try again, run opengen login in your terminal.',
  },
};

export default async function DevicePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user_code: code, result } = await searchParams;
  const answer = result === 'approved' || result === 'denied' ? answers[result] : null;
  return (
    <main className={styles.page} aria-labelledby="device-title">
      <div className={styles.layout}>
        <header className={styles.intro}>
          <a className={styles.brand} href="/">
            <img src="/brand/opengen-wordmark-on-dark.svg" width="142" height="34" alt="OpenGen" />
          </a>
          <span className={styles.eyebrow}>Command-line sign-in</span>
          <h1 id="device-title">{answer?.title ?? 'Connect a device'}</h1>
          <p>
            {answer?.text ??
              'On the next page you sign in, if you have not yet, and choose what the command-line tool can do.'}
          </p>
        </header>
        <div className={styles.request}>
          {answer ? (
            <section className={styles.card} aria-label="What to do next">
              <p role="status">{answer.next}</p>
            </section>
          ) : (
            <DeviceCode code={(typeof code === 'string' && readUserCode(code)) || ''} />
          )}
        </div>
      </div>
    </main>
  );
}
