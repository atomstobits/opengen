import { AgentIcon, agentIconSrc } from '../../brand-icons';
import { CopyButton } from '../../ui';
import type { ConnectAction } from './connect-actions';
import styles from './connect-cards.module.css';

function CopyLine({ action, quiet }: { action: ConnectAction; quiet?: boolean }) {
  if (!action.copy) return null;
  return (
    <div className={styles.copyLine}>
      <pre className={quiet ? styles.quiet : undefined}>
        <code>{action.copy.text}</code>
      </pre>
      <CopyButton
        text={action.copy.text}
        label={action.copy.label}
        ariaLabel={`${action.copy.label} for ${action.name}`}
      />
    </div>
  );
}

/** The button, the thing to copy and what happens next. The caller supplies the name. */
export function ConnectBody({ action }: { action: ConnectAction }) {
  return (
    <>
      {action.link && (
        <a
          className={`button ${action.link.adds ? 'button-dark' : 'button-outline'} ${styles.button}`}
          href={action.link.href}
        >
          {action.link.label} ↗
        </a>
      )}
      {action.steps && (
        <ol className={styles.steps}>
          {action.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
      <CopyLine action={action} quiet={action.link?.adds} />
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
        {action.name} setup guide →
      </a>
    );
  if (action.docs)
    return (
      <a className={styles.guide} href={action.docs}>
        {action.name} documentation ↗
      </a>
    );
  return null;
}

export function ConnectCard({
  action,
  onGuide = false,
}: {
  action: ConnectAction;
  onGuide?: boolean;
}) {
  const Heading = onGuide ? 'h2' : 'h3';
  return (
    <article className={styles.card} data-connect={action.name}>
      <Heading className={styles.name}>
        <Name action={action} />
      </Heading>
      <ConnectBody action={action} />
      {!onGuide && <GuideLink action={action} />}
    </article>
  );
}

/** The same card, closed until someone picks their app. */
export function ConnectDetails({ action }: { action: ConnectAction }) {
  return (
    <details className={styles.card} data-connect={action.name}>
      <summary className={styles.name}>
        <Name action={action} />
      </summary>
      <ConnectBody action={action} />
      <GuideLink action={action} />
    </details>
  );
}
