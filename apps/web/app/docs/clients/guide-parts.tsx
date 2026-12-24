import Image from 'next/image';
import type { ReactNode } from 'react';
import { webEdition } from '@opengen/web-edition';
import { firstImage } from '../../agent-setup-prompt';
import { CopyButton, Icon } from '../../ui';
import type { AgentClient } from './clients';
import type { ConnectAction } from './connect-actions';
import { pressAttribute, type ConnectPlace, type ConnectPress } from './connect-event';
import { CopyAndOpen } from './connect-press';
import { ExampleVideo } from './example-video';
import { examplePrice, guideExamples, tryActions } from './guide-examples';
import type { GuideStep, MainAction } from './guide-content';
import styles from './guide.module.css';

/** Other sites open in a new tab, so the guide stays. App links like cursor: open the app. */
const newTab = (href: string) =>
  href.startsWith('https:') ? { target: '_blank', rel: 'noopener' } : {};

export function PressLink({
  press,
  href,
  className,
  children,
  main = false,
}: {
  press: ConnectPress;
  href: string;
  className: string;
  children: ReactNode;
  main?: boolean;
}) {
  const tab = newTab(href);
  return (
    <a
      {...pressAttribute(press)}
      {...(main && { 'data-main-action': true })}
      {...tab}
      className={className}
      href={href}
    >
      {children} <Icon name="external" size={17} />
      {'target' in tab && <span className="sr-only"> (opens in a new tab)</span>}
    </a>
  );
}

export function PressCopy({
  press,
  text,
  label,
  ariaLabel,
  className,
  main = false,
}: {
  press: ConnectPress;
  text: string;
  label: string;
  ariaLabel?: string;
  className?: string;
  main?: boolean;
}) {
  return (
    <span
      {...pressAttribute(press)}
      {...(main && { 'data-main-action': true })}
      className={styles.press}
    >
      <CopyButton
        text={text}
        label={label}
        ariaLabel={ariaLabel}
        className={className}
        manualCopyLabel="Text to copy"
      />
    </span>
  );
}

/** What a card's copy button puts on the clipboard: commands to run, or an address or settings. */
export const copyPress = ({ id, copy }: ConnectAction, place: ConnectPlace): ConnectPress => ({
  assistant: id,
  action: copy?.label.startsWith('Copy command') ? 'copy_command' : 'copy_address',
  place,
});

/** The large button. The bar at the bottom of a phone repeats it. */
export function MainButton({
  action,
  place,
}: {
  action: MainAction;
  place: 'first_screen' | 'sticky_bar';
}) {
  const press = { assistant: action.assistant, action: action.action, place };
  const className = `button button-dark ${styles.mainButton}`;
  const main = place === 'first_screen';
  if (action.href === undefined)
    return (
      <PressCopy
        press={press}
        text={action.text}
        label={action.label}
        className={className}
        main={main}
      />
    );
  if (action.copies)
    return (
      <CopyAndOpen
        {...pressAttribute(press)}
        {...(main && { 'data-main-action': true })}
        href={action.href}
        text={action.copies}
        label={action.label}
        note={action.note}
        phoneNote={action.phoneNote}
        className={className}
      />
    );
  return (
    <PressLink press={press} href={action.href} className={className} main={main}>
      {action.label}
    </PressLink>
  );
}

/** Who gets the free images. A self-hosted copy has no such offer, so it says nothing. */
export function FreeLine() {
  if (!webEdition.features.billing) return null;
  return (
    <p className={styles.freeLine} data-testid="guide-free">
      2 free images for new accounts opened with Google or GitHub. <span>No card, no API key.</span>
    </p>
  );
}

/** A drawn example of one request and its real result. It looks like no assistant's own window. */
export function ResultMock({ typed = false }: { typed?: boolean }) {
  const [example] = guideExamples();
  if (!example) return null;
  const { src, alt, model } = example;
  return (
    <figure className={styles.mock}>
      <div className={styles.mockTop}>
        <span className={styles.mockLabel}>Example</span>
      </div>
      <p className={typed ? `${styles.mockAsk} ${styles.typed}` : styles.mockAsk}>
        <span className="sr-only">You ask: </span>
        Make an editorial photo of pour-over coffee in a sunlit Kyoto ceramics workshop
      </p>
      <Image
        className={styles.mockPicture}
        src={src}
        alt={alt}
        width={960}
        height={640}
        sizes="(max-width: 760px) calc(100vw - 56px), 600px"
        priority
      />
      <figcaption>
        {model}
        {webEdition.features.billing && ' · free for new Google or GitHub accounts'}
      </figcaption>
    </figure>
  );
}

export function Steps({ steps }: { steps: readonly GuideStep[] }) {
  return (
    <ol className={styles.steps}>
      {steps.map(({ title, help }) => (
        <li key={title}>
          <h3>{title}</h3>
          <p>{help}</p>
        </li>
      ))}
    </ol>
  );
}

/** A labelled block of text, such as a command or a prompt, with a button to copy it. */
export function CopyBlock({
  label,
  text,
  copyLabel,
  ariaLabel,
  press,
  testId,
}: {
  label: string;
  text: string;
  /** Leave it out where the main button copies the same text. */
  copyLabel?: string;
  ariaLabel?: string;
  press: ConnectPress;
  testId?: string;
}) {
  return (
    <div className={styles.copyBlock} data-testid={testId}>
      <span>{label}</span>
      <pre>
        <code>{text}</code>
      </pre>
      {copyLabel && <PressCopy press={press} text={text} label={copyLabel} ariaLabel={ariaLabel} />}
    </div>
  );
}

export function Examples({
  client,
  assistant,
  origin,
}: {
  client: AgentClient;
  assistant: ConnectPress['assistant'];
  origin: string;
}) {
  return (
    <ul className={styles.examples}>
      {guideExamples().map((example) => {
        const { modelId, model, title, prompt, src, poster, alt } = example;
        const price = examplePrice(example);
        const { open, command, copy } = tryActions(example, client, origin);
        const press = (action: ConnectPress['action']): ConnectPress => ({
          assistant,
          action,
          place: 'examples',
        });
        return (
          <li key={modelId} className={styles.example}>
            <div className={styles.exampleMedia}>
              {poster ? (
                <ExampleVideo src={src} poster={poster} alt={alt} />
              ) : (
                <Image
                  src={src}
                  alt={alt}
                  width={960}
                  height={640}
                  sizes="(max-width: 760px) 80vw, 400px"
                />
              )}
            </div>
            <div className={styles.exampleText}>
              <h3>{title}</h3>
              <p className={styles.exampleModel}>
                {model}
                {price && (
                  <span
                    className={
                      modelId === firstImage.modelId && webEdition.features.billing
                        ? styles.free
                        : undefined
                    }
                  >
                    {price}
                  </span>
                )}
              </p>
              <p className={styles.examplePrompt}>{prompt}</p>
              <div className={styles.exampleActions}>
                {open && (
                  <PressLink
                    press={press('try_prompt')}
                    href={open.href}
                    className="button button-outline"
                  >
                    {open.label}
                  </PressLink>
                )}
                {command && (
                  <PressCopy
                    press={press('copy_command')}
                    text={command.text}
                    label={command.label}
                    ariaLabel={`${command.label} for ${title}`}
                    className="button button-outline"
                  />
                )}
                {copy && (
                  <PressCopy
                    press={press('copy_prompt')}
                    text={copy.text}
                    label={copy.label}
                    ariaLabel={`${copy.label} for ${title}`}
                    className={open || command ? styles.quietCopy : 'button button-outline'}
                  />
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
