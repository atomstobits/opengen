import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { webEdition } from '@opengen/web-edition';
import { setupLine } from '../../../agent-setup-prompt';
import { JsonLd, pageMetadata, siteOrigin } from '../../../seo';
import { AgentPromptBox } from '../../agent-prompt-box';
import { buildDocPageJsonLd } from '../../docs-jsonld';
import { renderInlineMarkdown } from '../../markdown-article';
import { RelatedArticles } from '../../related-articles-list';
import { buildClientAgentPrompt, renderClientPageMarkdown } from '../client-markdown';
import {
  AGENT_REVIEW_DATE,
  agentClients,
  buildClientSetupTitle,
  findAgentClient,
  type AgentClient,
} from '../clients';
import { connectActions, mcpAddress } from '../connect-actions';
import { clientExample, firstPrompt, freeImageNote, startsFree } from '../first-image';
import { guideContent, mainAction, runsCommands } from '../guide-content';
import {
  CopyBlock,
  Examples,
  FreeLine,
  MainButton,
  PressCopy,
  PressLink,
  ResultMock,
  Steps,
  copyPress,
} from '../guide-parts';
import { GuideShell } from '../guide-shell';
import styles from '../guide.module.css';

export function generateStaticParams() {
  return agentClients.map(({ slug }) => ({ client: slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ client: string }> }) {
  const client = findAgentClient((await params).client);
  if (!client) {
    return { title: 'Page Not Found | OpenGen', robots: { index: false, follow: false } };
  }
  return pageMetadata({
    title: buildClientSetupTitle(client),
    description: `${client.summary} Setup steps and what we have tested.`,
    path: `/docs/clients/${client.slug}`,
    markdownPath: `/docs/clients/${client.slug}.md`,
  });
}

function Answer({ question, children }: { question: string; children: ReactNode }) {
  return (
    <div>
      <h3>{question}</h3>
      <p>{children}</p>
    </div>
  );
}

function Answers({
  client,
  app,
  origin,
}: {
  client: AgentClient;
  /** Left out for the terminal guide, which has no app to name. */
  app?: string;
  origin: string;
}) {
  const { extra } = guideContent(client);
  const imageNote = freeImageNote();
  if (client.publicDiscoveryOnly)
    return (
      <div className={styles.answers}>
        <Answer question="Do I need an account?">
          No. Public model discovery works without a workspace, payment or API key.
        </Answer>
        <Answer question="Can it make a picture?">
          Not from here. The read-only address can’t generate, upload or see an account. Use the{' '}
          <a href="/playground">Playground</a>, or <a href="/docs/clients">connect an assistant</a>{' '}
          that can sign in.
        </Answer>
      </div>
    );
  return (
    <div className={styles.answers}>
      <Answer question="What does it cost?">
        Adding OpenGen and looking up models and prices is free. You pay for what you make, and you
        see the price first.{' '}
        {imageNote ? (
          renderInlineMarkdown(imageNote, origin)
        ) : (
          <>
            To make something, add <a href="/app/providers">your own provider keys (BYOK)</a> or
            workspace credit on your gateway.
          </>
        )}
      </Answer>
      <Answer question="Which account pays?">
        The OpenGen workspace you choose when you sign in{app && `, not your ${app} plan`}. If you
        add your own provider keys (BYOK), a request can use those instead. You can also set a
        spending limit.
      </Answer>
      <Answer question="What am I approving?">
        The sign-in page shows the app’s name, where it sends you back, its permissions and the
        workspace that pays. Read lets it look up models and prices. Generate lets it start paid
        jobs within your workspace’s rules. Denying access gives it nothing.
      </Answer>
      <Answer question="How do I remove access?">
        {app ? (
          <>
            Revoke it in <a href="/app/apps">your connected apps</a>, then remove OpenGen from {app}
            .
          </>
        ) : (
          <>
            Run <code>opengen logout</code>. You can also revoke it in{' '}
            <a href="/app/apps">your connected apps</a>.
          </>
        )}{' '}
        Signing out of the website does not revoke it. Use a separate API key for each application.
      </Answer>
      {extra && <Answer question={extra.question}>{extra.answer}</Answer>}
      <Answer question="Can I only look up prices?">
        {app ? 'Yes. Add ' : 'An assistant can. Give it '}
        <code>{origin}/mcp/readonly</code>
        {app && ' instead'}. It needs no sign-in and can’t make or spend anything.
      </Answer>
    </div>
  );
}

const Help = () => (
  <section className={styles.section} data-testid="guide-help" aria-labelledby="recovery-title">
    <h2 id="recovery-title">If setup stops halfway</h2>
    <div className={styles.folds}>
      <details>
        <summary>The browser sign-in is unavailable</summary>
        <p>
          The OpenGen site you use must have sign-in set up. Open <a href="/app">your workspace</a>{' '}
          to check. An assistant that runs on its maker’s servers also needs a public HTTPS address.
          Installing code inside its sandbox does not connect it.
        </p>
      </details>
      <details>
        <summary>I denied consent or chose the wrong workspace</summary>
        <p>
          Connect again and check the workspace before you approve. A key stays in the workspace it
          was made in. To change an assistant’s workspace, revoke its old access and sign in again.
        </p>
      </details>
      <details>
        <summary>Local login expired or was interrupted</summary>
        <p>
          Run <code>opengen doctor</code> with the CLI installed, and sign in again if it says
          expired or revoked. If it says that another process is refreshing the login and none is
          running, wait 30 seconds and try again. Before version 0.1.6, remove the file{' '}
          <code>auth.json.lock</code> yourself. Never bypass token-reuse checks or share the
          profile.
        </p>
      </details>
      <details>
        <summary>I want to disconnect</summary>
        <p>
          Revoke the app in <a href="/app/apps">your connected apps</a>, then remove it from the
          assistant’s settings. In the CLI, <code>opengen logout</code> revokes access before it
          deletes the private profile. If that fails, keep the profile and try again.
        </p>
      </details>
    </div>
  </section>
);

export default async function ClientSetupPage({ params }: { params: Promise<{ client: string }> }) {
  const client = findAgentClient((await params).client);
  if (!client) notFound();
  const origin = siteOrigin();
  const reviewedAt = client.reviewedAt ?? AGENT_REVIEW_DATE;
  const path = `/docs/clients/${client.slug}`;
  const { app, heading, lead, steps } = guideContent(client);
  const main = mainAction(client, origin);
  const { assistant } = main;
  const terminal = runsCommands(client);
  const cli = client.slug === 'cli';
  const [own, ...others] = connectActions(origin).filter(({ guide }) => guide === client.slug);
  const canCreate = !client.publicDiscoveryOnly;
  const name = client.slug === 'muse' ? app : client.name;

  const actions = [own!, ...others];
  /** The commands printed under the buttons. */
  const printed = terminal ? actions : cli ? [own!] : others;
  const snippet = client.snippet?.(origin);
  const visible = new Set([mcpAddress(origin), ...printed.map(({ copy }) => copy?.text)]);
  const secondarySnippet = clientExample(client, origin);
  const bindingCommand = ['cursor', 'claude-code'].includes(client.slug)
    ? `opengen bind preview --client ${client.slug} --config "$PWD/${client.slug === 'cursor' ? '.cursor/mcp.json' : '.mcp.json'}" --url ${origin}`
    : null;
  const prompt = firstPrompt(client, origin);
  const inSteps = (action: 'copy_command' | 'copy_address' | 'copy_prompt') =>
    ({ assistant, action, place: 'steps' }) as const;

  return (
    <GuideShell
      current={{ slug: client.slug, name }}
      stickyAction={<MainButton action={main} place="sticky_bar" />}
    >
      <JsonLd
        data={buildDocPageJsonLd({
          schemaType: 'HowTo',
          title: buildClientSetupTitle(client),
          h1: heading,
          description: `${client.summary} Setup steps and what we have tested.`,
          path,
          reviewedAt,
          keywords: [client.name, 'OpenGen', 'MCP', client.approach, client.kind],
          breadcrumbs: [
            { name: 'OpenGen', path: '/' },
            { name: 'Docs', path: '/docs' },
            { name: 'Agent clients', path: '/docs/clients' },
            { name: client.name, path },
          ],
          steps: steps.map(({ title, help }) => ({ name: title, text: help })),
        })}
      />
      <header className={styles.hero} data-testid="guide-first-screen">
        <div className={styles.pitch}>
          <h1>{heading}</h1>
          <p className={styles.lead}>{lead}</p>
          <div className={styles.actions}>
            <MainButton action={main} place="first_screen" />
            {/* Instinct cannot make a picture, so there the offer belongs to the Playground. */}
            {!canCreate && (
              <a className={`button button-outline ${styles.secondButton}`} href="/playground">
                Make a picture in the Playground
              </a>
            )}
            <FreeLine />
            {terminal && (
              <p className={styles.hint}>Paste this into {app}, then approve the sign-in.</p>
            )}
            {!terminal && main.href !== undefined && own?.copy && (
              <PressCopy
                press={copyPress(own, 'first_screen')}
                text={own.copy.text}
                label={own.copy.label}
                className={`button button-outline ${styles.secondButton}`}
              />
            )}
            {(client.kind !== 'Hosted assistant' || cli || assistant === 'chatgpt') && (
              <p className={styles.onPhone} data-testid="guide-on-phone">
                <a href="/docs/clients/claude">On your phone? Add OpenGen to Claude instead.</a>
              </p>
            )}
          </div>
        </div>
        <ResultMock typed={terminal || cli} />
        {printed.length > 0 && (
          <div className={styles.commands}>
            {terminal && (
              <p className={styles.setupLine}>
                <span>The button copies this line</span>
                <code>{setupLine(origin, startsFree(client))}</code>
              </p>
            )}
            {printed.map((action) => (
              <CopyBlock
                key={action.id}
                label={
                  cli
                    ? 'Run these in your terminal'
                    : terminal
                      ? 'Or run it yourself'
                      : `Or in ${action.name}`
                }
                text={action.copy!.text}
                copyLabel={cli ? undefined : action.copy!.label}
                ariaLabel={`${action.copy!.label} for ${action.name}`}
                press={copyPress(action, 'first_screen')}
              />
            ))}
            {terminal && own?.link && (
              <PressLink
                press={{ assistant, action: 'add', place: 'first_screen' }}
                href={own.link.href}
                className={`button button-outline ${styles.secondButton}`}
              >
                {own.link.label}
              </PressLink>
            )}
          </div>
        )}
      </header>

      <section className={styles.section} data-testid="guide-steps" aria-labelledby="setup-title">
        <h2 id="setup-title">How it works</h2>
        <Steps steps={steps} />
        {secondarySnippet && cli && (
          <CopyBlock
            label={secondarySnippet.label}
            text={secondarySnippet.code}
            copyLabel="Copy generate command"
            press={inSteps('copy_command')}
          />
        )}
        <CopyBlock
          testId="first-prompt"
          label={
            cli
              ? 'Or paste this into an assistant that runs commands'
              : startsFree(client)
                ? 'Your first picture. It is refused unless it costs $0.'
                : canCreate
                  ? 'Your first prompt. Looking up models and prices is free.'
                  : 'Your first question. It is free.'
          }
          text={prompt}
          copyLabel="Copy first prompt"
          press={inSteps('copy_prompt')}
        />
        <details className={styles.fold}>
          <summary>Set it up by hand</summary>
          {canCreate && !cli && (
            <CopyBlock
              label="OpenGen’s address"
              text={mcpAddress(origin)}
              copyLabel="Copy address"
              press={inSteps('copy_address')}
            />
          )}
          {snippet && !visible.has(snippet.code) && (
            <CopyBlock
              label={snippet.label}
              text={snippet.code}
              copyLabel="Copy example"
              press={inSteps('copy_command')}
            />
          )}
          <ol className={styles.longSteps}>
            {client.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {actions.map(({ id, then }) => (
            <p key={id}>{then}</p>
          ))}
          {secondarySnippet && !cli && (
            <CopyBlock
              label={secondarySnippet.label}
              text={secondarySnippet.code}
              copyLabel="Copy configuration"
              press={inSteps('copy_address')}
            />
          )}
          {bindingCommand && (
            <>
              <h3>Preview a project configuration change</h3>
              <p>
                With the OpenGen CLI installed on Node 22.12 or later, this shows the change and
                writes nothing. Keep the printed previewId. After you have checked it, run apply
                with the same options and --preview-id. No global file is touched and no token is
                copied.
              </p>
              <CopyBlock
                label="In your project folder"
                text={bindingCommand}
                copyLabel="Copy preview command"
                press={inSteps('copy_command')}
              />
            </>
          )}
        </details>
      </section>

      {canCreate && (
        <section
          className={styles.section}
          data-testid="guide-examples"
          aria-labelledby="examples-title"
        >
          <h2 id="examples-title">Try one of these</h2>
          <p className={styles.sectionLead}>
            Real results. {cli ? 'Each command shows the price first.' : 'You see the price first.'}
          </p>
          <Examples client={client} assistant={assistant} origin={origin} />
        </section>
      )}

      <section
        className={styles.section}
        data-testid="guide-answers"
        aria-labelledby="answers-title"
      >
        <h2 id="answers-title">Good to know</h2>
        <Answers client={client} app={cli ? undefined : app} origin={origin} />
      </section>

      {canCreate && <Help />}

      <section className={styles.section}>
        <details className={styles.fold} data-testid="guide-evidence" id="evidence">
          <summary>What we have tested</summary>
          <p className={styles.badge}>{client.verification?.badge ?? 'VERIFICATION PENDING'}</p>
          <p>{client.caution}</p>
          <dl className={styles.evidence}>
            <div>
              <dt>Actual client, version and test date</dt>
              <dd>
                {client.verification?.detailEvidence ?? 'None recorded. Not verified end to end.'}
              </dd>
            </div>
            <div>
              <dt>OpenGen protocol evidence</dt>
              <dd>Local authorization and CLI fixtures, separate from client compatibility.</dd>
            </div>
            <div>
              <dt>How it connects</dt>
              <dd>
                {client.approach}. {client.kind}.
              </dd>
            </div>
            <div>
              <dt>Instructions based on</dt>
              <dd>
                <a href={client.source.url}>{client.source.label}</a>, reviewed {reviewedAt}. Client
                interfaces and permissions can change.
              </dd>
            </div>
          </dl>
          <p>
            <a href="/docs/clients#support-matrix">Compare every app we have tested</a>
          </p>
        </details>
      </section>

      <section className={styles.section} data-testid="guide-docs" aria-labelledby="docs-title">
        <h2 id="docs-title">More from OpenGen</h2>
        <ul className={styles.links}>
          {canCreate && (
            <li>
              <a href="/app">Open your workspace</a>
            </li>
          )}
          <li>
            <a href="/playground">Create in browser</a>
          </li>
          <li>
            <a href="/models">Explore models</a>
          </li>
          {canCreate && !cli && (
            <li>
              <a href="/docs/clients/cli">Use the command line instead</a>
            </li>
          )}
          {canCreate && (
            <li>
              <a href="/app/keys">Manage workspace API keys</a>
            </li>
          )}
          {canCreate && webEdition.features.billing && (
            <li>
              <a href="/billing">Add workspace credit</a>
            </li>
          )}
          <li>
            <a href="/docs/mcp">All MCP tools</a>
          </li>
          <li>
            <a href="/docs/quickstart">Quickstart</a>
          </li>
          <li>
            <a href="/docs">All docs</a>
          </li>
        </ul>
        <RelatedArticles path={path} className={styles.articles} />
      </section>

      <AgentPromptBox
        prompt={buildClientAgentPrompt(client)}
        markdownUrl={`${path}.md`}
        pageMarkdown={renderClientPageMarkdown(client, origin)}
        label={`${client.name} setup agent prompt`}
      />
    </GuideShell>
  );
}
