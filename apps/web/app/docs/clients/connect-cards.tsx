import { AgentIcon, agentIconSrc } from '../../brand-icons';
import type { ConnectAction } from './connect-actions';
import { PressCopy, PressLink, copyPress } from './guide-parts';
import styles from './connect-cards.module.css';

function CopyLine({ action }: { action: ConnectAction }) {
  if (!action.copy) return null;
  const { label, text } = action.copy;
  const button = (
    <PressCopy
      press={copyPress(action, 'hub')}
      text={text}
      label={label}
      ariaLabel={`${label} for ${action.name}`}
      className={styles.copy}
    />
  );
  // An app's button already fills this in, so the text is only there to fall back on. A terminal
  // app's button is for its desktop version, and people read a command before they run it.
  if (action.link?.adds && action.place === 'app') return button;
  return (
    <div className={styles.copyLine}>
      <pre>
        <code>{text}</code>
      </pre>
      {button}
    </div>
  );
}

/** The button, the thing to copy and what happens next. */
function ConnectBody({ action }: { action: ConnectAction }) {
  return (
    <>
      {action.link && (
        <PressLink
          press={{ assistant: action.id, action: action.link.adds ? 'add' : 'open', place: 'hub' }}
          className={`button button-outline ${styles.button}`}
          href={action.link.href}
        >
          {action.link.label}
        </PressLink>
      )}
      {action.steps && (
        <ol className={styles.steps}>
          {action.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
      <CopyLine action={action} />
      <p className={styles.then}>{action.then}</p>
    </>
  );
}

function Name({ action }: { action: ConnectAction }) {
  const slug = action.guide ?? action.name;
  return (
    <>
      {/* CSS draws the letters: as text they would read "VSVS Code" in the page source. */}
      {agentIconSrc(slug) ? (
        <span className={styles.icon} aria-hidden="true">
          <AgentIcon slug={slug} size={22} />
        </span>
      ) : (
        <span className={styles.icon} aria-hidden="true" data-letters={action.name.slice(0, 2)} />
      )}
      {action.name}
    </>
  );
}

function GuideLink({ action }: { action: ConnectAction }) {
  if (action.guide)
    return (
      <a className={styles.guide} href={`/docs/clients/${action.guide}`}>
        {action.name} setup guide
      </a>
    );
  if (action.docs)
    return (
      <a className={styles.guide} href={action.docs} target="_blank" rel="noopener">
        {action.name} documentation ↗
      </a>
    );
  return null;
}

export function ConnectCard({ action }: { action: ConnectAction }) {
  return (
    <article className={styles.card} data-connect={action.name} id={action.id}>
      <h3 className={styles.name}>
        <Name action={action} />
      </h3>
      <ConnectBody action={action} />
      <GuideLink action={action} />
    </article>
  );
}

/** The same card, closed until someone picks their app. */
export function ConnectDetails({ action }: { action: ConnectAction }) {
  return (
    <details className={styles.card} data-connect={action.name} id={action.id}>
      <summary className={styles.name}>
        <Name action={action} />
      </summary>
      <ConnectBody action={action} />
      <GuideLink action={action} />
    </details>
  );
}
