import { formatUsdPrice } from '../format-usd';
import { AppLink } from '../ui';
import { FIRST_KEY_DAYS } from './first-key';
import { AddCreditNote, type FirstRequestState } from './first-request-panel';
import styles from './settings-console.module.css';

/** What the keys page shows before the first key: one button that makes it and copies a command. */
export function FirstKeyStart({
  state,
  hosted,
  busy,
  onCreate,
  onOtherSettings,
}: {
  state: FirstRequestState;
  hosted: boolean;
  busy: boolean;
  onCreate: () => void;
  onOtherSettings: () => void;
}) {
  const first = state.status === 'ready' ? state.first : null;
  // While the price is still loading, the button works and its dialog shows the price.
  const command = Boolean(first) || state.status === 'loading';
  return (
    <div className={styles.emptyState}>
      <h3>No API keys yet</h3>
      <p>
        {!command
          ? 'Create a key to call the API from your own code.'
          : 'This button makes a key and copies a command. Paste it into a terminal to make '}
        {command && !first && 'your first image.'}
        {first?.kind === 'free' && (
          <>a free image. You have {first.remaining} left. It can’t charge you.</>
        )}
        {first?.kind === 'paid' && (
          <>
            one image with {first.modelName} for about {formatUsdPrice(first.costMicros)}.
            {first.request.billing === 'byok' && ' Your provider bills you for it.'}
            {first.needsCredit && <AddCreditNote hosted={hosted} />}
          </>
        )}
      </p>
      <button
        type="button"
        className={`button button-dark ${styles.firstKeyButton}`}
        disabled={busy}
        onClick={onCreate}
      >
        {busy ? 'Creating…' : command ? 'Create key and copy the command' : 'Create key'}
      </button>
      <p className={styles.firstKeyNote}>
        The key can read and generate, and ends in {FIRST_KEY_DAYS} days.{' '}
        <button type="button" disabled={busy} onClick={onOtherSettings}>
          Other settings
        </button>
      </p>
      <p className={styles.firstKeyNote}>
        For Claude, ChatGPT or Cursor you need no key. Connect them in{' '}
        <AppLink href="/app/apps">Agents &amp; AI Tools</AppLink>.
      </p>
    </div>
  );
}
