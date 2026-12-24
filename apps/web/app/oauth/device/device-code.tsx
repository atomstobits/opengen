'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { Icon } from '../../ui';
import styles from '../consent/consent.module.css';
import { openRequest } from './open-request';
import device from './device.module.css';

/** A code from a link is filled in, but never sent by itself: the person compares it first. */
export function DeviceCode({ code }: { code: string }) {
  const [typed, setTyped] = useState(code);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    // Keep the code out of the browser history and of anything that reads the address.
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem('');
    const outcome = await openRequest(typed);
    if ('location' in outcome) window.location.assign(outcome.location);
    else setProblem(outcome.problem);
    setBusy(false);
  }
  return (
    <form
      className={`${styles.card} og-private-content`}
      data-og-private="true"
      onSubmit={submit}
      aria-labelledby="code-title"
    >
      <h2 id="code-title">
        {code
          ? 'Check that your terminal shows this code.'
          : 'Enter the code shown in your terminal.'}
      </h2>
      <input
        className={device.code}
        aria-label="Code"
        aria-describedby="code-warning"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        placeholder="XXXX-XXXX"
        maxLength={40}
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        required
      />
      <p id="code-warning" className={device.warning}>
        Continue only if you just ran <code>opengen login</code> yourself. If someone sent you this
        link or code, close this page. Approving it lets them spend your credit.
      </p>
      {problem && (
        <p className="error-notice" role="alert">
          {problem}
        </p>
      )}
      <div className={styles.actions}>
        <button type="submit" className="button button-dark" disabled={busy}>
          Continue <Icon name="arrow" size={16} />
        </button>
      </div>
    </form>
  );
}
