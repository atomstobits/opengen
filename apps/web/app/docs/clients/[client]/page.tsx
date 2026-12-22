import { notFound } from 'next/navigation';
import { webEdition } from '@opengen/web-edition';
import { AgentIcon } from '../../../brand-icons';
import { JsonLd, pageMetadata, siteOrigin } from '../../../seo';
import { CopyButton, Footer } from '../../../ui';
import { AgentPromptBox } from '../../agent-prompt-box';
import { buildDocPageJsonLd } from '../../docs-jsonld';
import { DocsShell } from '../../docs-shell';
import { buildClientAgentPrompt, renderClientPageMarkdown } from '../client-markdown';
import {
  AGENT_REVIEW_DATE,
  agentClients,
  agentSetupPrompt,
  buildClientSetupTitle,
  findAgentClient,
} from '../clients';
import { actionsForGuide, mcpAddress } from '../connect-actions';
import { ConnectBody, ConnectCard } from '../connect-cards';
import connect from '../connect-cards.module.css';
import styles from '../setup.module.css';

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
    description: `${client.summary} Documentation-based setup, with explicit OpenGen verification status.`,
    path: `/docs/clients/${client.slug}`,
    markdownPath: `/docs/clients/${client.slug}.md`,
  });
}

const onThisPage = [
  ['setup-title', 'Setup steps'],
  ['consent-title', 'Workspace consent'],
  ['recovery-title', 'Troubleshooting'],
] as const;

export default async function ClientSetupPage({ params }: { params: Promise<{ client: string }> }) {
  const client = findAgentClient((await params).client);
  if (!client) notFound();
  const origin = siteOrigin();
  const reviewedAt = client.reviewedAt ?? AGENT_REVIEW_DATE;
  const actions = actionsForGuide(client.slug, origin);
  const snippet = client.snippet?.(origin);
  const repeatsAction = actions.some((action) => action.copy?.text === snippet?.code);
  const copiesAddress = actions.some((action) => action.copy?.text === mcpAddress(origin));
  const secondarySnippet = client.secondarySnippet?.(origin);
  const bindingCommand = ['cursor', 'claude-code'].includes(client.slug)
    ? `opengen bind preview --client ${client.slug} --config "$PWD/${client.slug === 'cursor' ? '.cursor/mcp.json' : '.mcp.json'}" --url ${origin}`
    : null;
  const firstPrompt = client.publicDiscoveryOnly
    ? agentSetupPrompt(client, origin)
    : client.slug === 'cli'
      ? 'Use the OpenGen CLI to run `opengen doctor`, inspect `openai/gpt-image-2` for `text-to-image` and its published pricing for a 1K low-quality studio product photo of a matte ceramic teapot on dark slate, and wait for my approval before running `opengen generate`.'
      : 'Check my OpenGen workspace balance, inspect `openai/gpt-image-2` for `text-to-image` and its published pricing for a 1K low-quality studio product photo of a matte ceramic teapot on dark slate, and wait for my approval before generating.';

  return (
    <>
      <JsonLd
        data={buildDocPageJsonLd({
          schemaType: 'HowTo',
          title: buildClientSetupTitle(client),
          h1: `Create with ${client.name}`,
          description: `${client.summary} Documentation-based setup with explicit OpenGen verification status.`,
          path: `/docs/clients/${client.slug}`,
          reviewedAt,
          keywords: [client.name, 'OpenGen', 'MCP', client.approach, client.kind],
          breadcrumbs: [
            { name: 'OpenGen', path: '/' },
            { name: 'Docs', path: '/docs' },
            { name: 'Agent clients', path: '/docs/clients' },
            { name: client.name, path: `/docs/clients/${client.slug}` },
          ],
          steps: client.steps.map((step, index) => ({
            name: `Step ${index + 1}`,
            text: step,
          })),
        })}
      />
      <DocsShell
        activePath={`/docs/clients/${client.slug}`}
        onThisPage={client.publicDiscoveryOnly ? [onThisPage[0]] : onThisPage}
      >
        <main className={styles.page}>
          <nav className={styles.breadcrumb} aria-label="Breadcrumb">
            <a href="/">OpenGen</a>
            <span aria-hidden="true">/</span>
            <a href="/docs">Docs</a>
            <span aria-hidden="true">/</span>
            <a href="/docs/clients">Agent clients</a>
            <span aria-hidden="true">/</span>
            <span>{client.name}</span>
          </nav>
          <header className={styles.detailHero}>
            <span className={styles.monogram} aria-hidden="true">
              <AgentIcon slug={client.slug} fallback={client.monogram} size={26} />
            </span>
            <span className="eyebrow">{client.kind.toUpperCase()}</span>
            <h1>Create with {client.name}.</h1>
            <p>{client.summary}</p>
            <div className={connect.onGuide} id="connect">
              {actions.length === 1 ? (
                <div className={connect.card}>
                  <ConnectBody action={actions[0]!} />
                </div>
              ) : (
                actions.map((action) => <ConnectCard key={action.name} action={action} onGuide />)
              )}
            </div>
            <div className={styles.actions}>
              {client.publicDiscoveryOnly ? (
                <a className="button button-outline" href="/models">
                  Explore models →
                </a>
              ) : (
                <a className="button button-outline" href="/app">
                  Open your workspace ↗
                </a>
              )}
              <a className={styles.textLink} href="/playground">
                Create in browser →
              </a>
            </div>
          </header>
          <div className={styles.detailGrid}>
            <section className={styles.instructions} aria-labelledby="setup-title">
              <span className={styles.kind}>{client.approach}</span>
              <h2 id="setup-title">A few steps to get connected.</h2>
              <ol className={styles.steps}>
                {client.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              {!client.publicDiscoveryOnly && client.slug !== 'cli' && !copiesAddress && (
                <div className={styles.codeBlock}>
                  <span>Endpoint format · use your configured gateway</span>
                  <div>
                    <code>{origin}/mcp</code>
                    <CopyButton text={`${origin}/mcp`} label="Copy address" />
                  </div>
                </div>
              )}
              {snippet && !repeatsAction && (
                <div className={styles.codeBlock}>
                  <span>{snippet.label}</span>
                  <pre>
                    <code>{snippet.code}</code>
                  </pre>
                  <CopyButton text={snippet.code} label="Copy example" />
                </div>
              )}
              {secondarySnippet && (
                <div className={styles.codeBlock}>
                  <span>{secondarySnippet.label}</span>
                  <pre>
                    <code>{secondarySnippet.code}</code>
                  </pre>
                  <CopyButton
                    text={secondarySnippet.code}
                    label={client.slug === 'cli' ? 'Copy generate command' : 'Copy configuration'}
                  />
                </div>
              )}
              {bindingCommand && (
                <details className={styles.codeBlock}>
                  <summary>Preview a project configuration change</summary>
                  <p>
                    With the reviewed portable OpenGen CLI installed on Node 22.12 or later, preview
                    the change below. Preview writes nothing. Preserve the printed previewId, then
                    use apply with the same options and --preview-id only after review. No global
                    destination is selected and no token is copied.
                  </p>
                  <pre>
                    <code>{bindingCommand}</code>
                  </pre>
                  <CopyButton text={bindingCommand} label="Copy preview command" />
                </details>
              )}
              <div
                className={`${styles.codeBlock} ${styles.promptBlock}`}
                data-testid="first-prompt"
              >
                <span>Try your first prompt · discovery is free</span>
                <pre className={styles.promptPre}>
                  <code>{firstPrompt}</code>
                </pre>
                <CopyButton text={firstPrompt} label="Copy first prompt" />
              </div>
              <p className={styles.source}>
                Instructions based on <a href={client.source.url}>{client.source.label} ↗</a>,
                reviewed {reviewedAt}. Client interfaces and permissions can change.
              </p>
              {client.publicDiscoveryOnly ? null : client.slug === 'cli' ? (
                <p>
                  Need a scoped key for scripts or servers?{' '}
                  <a href="/app/keys">Manage workspace API keys →</a>
                </p>
              ) : (
                <p>
                  Prefer a shell workflow?{' '}
                  <a href="/docs/clients/cli">Use OpenGen’s CLI and browser login →</a>
                </p>
              )}
            </section>
            <aside className={styles.aside} aria-label="Setup evidence and permissions">
              <span className={styles.status}>
                {client.verification?.badge ?? 'VERIFICATION PENDING'}
              </span>
              <h2>Know what you’re connecting.</h2>
              <p>{client.caution}</p>
              <p className={styles.creditNote}>
                {client.publicDiscoveryOnly ? (
                  'Public model discovery works without a workspace, payment or API key.'
                ) : webEdition.features.billing ? (
                  <>
                    New personal workspaces start with $0 managed credit.{' '}
                    <a href="/billing">Add workspace credit ↗</a>
                  </>
                ) : (
                  <>
                    Model discovery is free. Connect your own provider keys in{' '}
                    <a href="/app/providers">Provider keys (BYOK) ↗</a>
                  </>
                )}
              </p>
              <dl className={styles.evidence}>
                <div>
                  <dt>Documentation reviewed</dt>
                  <dd>{reviewedAt}</dd>
                </div>
                <div>
                  <dt>Actual client / version / test date</dt>
                  <dd>
                    {client.verification?.detailEvidence ??
                      (client.slug === 'cli'
                        ? 'Source CLI fixtures only. No deployed identity-provider test.'
                        : 'None recorded. Not verified end to end.')}
                  </dd>
                </div>
                <div>
                  <dt>OpenGen protocol evidence</dt>
                  <dd>Local authorization and CLI fixtures, separate from client compatibility.</dd>
                </div>
              </dl>
              <a href="/docs/clients#support-matrix">Compare support evidence →</a>
            </aside>
          </div>
          {!client.publicDiscoveryOnly && (
            <>
              <section className={styles.consent} aria-labelledby="consent-title">
                <span className="eyebrow">YOU CHOOSE THE WORKSPACE</span>
                <h2 id="consent-title">Connect with a clear view of the cost.</h2>
                <div className={styles.routes}>
                  <div>
                    <h3>Review consent</h3>
                    <p>
                      Check the app name, callback destination, permissions and paying workspace.
                      Read allows discovery; generate permits billable jobs within your workspace’s
                      rules. Denying consent grants no access.
                    </p>
                  </div>
                  <div>
                    <h3>Start with discovery</h3>
                    <p>
                      Ask for catalog search and inspect a model’s schema and published pricing.
                      Check availability and the spending ceiling before generation.{' '}
                      {webEdition.features.billing ? (
                        <>
                          Your new personal workspace starts with $0 managed credit —{' '}
                          <a href="/billing">Add workspace credit ↗</a> when you are ready to run
                          managed jobs.
                        </>
                      ) : (
                        <>
                          Configure <a href="/app/providers">provider keys (BYOK) ↗</a> or workspace
                          credit on your gateway when you are ready to run jobs.
                        </>
                      )}
                    </p>
                  </div>
                  <div>
                    <h3>Stay in control</h3>
                    <p>
                      Manage connected apps and revoke their authorizations in your workspace. Keep
                      API keys separate for each application. Signing out of the website does not
                      revoke an agent’s grant.
                    </p>
                  </div>
                </div>
              </section>
              <section className={styles.recovery} aria-labelledby="recovery-title">
                <h2 id="recovery-title">If setup stops halfway</h2>
                <details>
                  <summary>The browser sign-in is unavailable</summary>
                  <p>
                    Your deployment must have sign-in configured. Start at{' '}
                    <a href="/app">your workspace</a> to check availability. Hosted assistants need
                    a publicly reachable HTTPS endpoint; installing code inside their sandbox does
                    not create a hosted connector.
                  </p>
                </details>
                <details>
                  <summary>I denied consent or chose the wrong workspace</summary>
                  <p>
                    Start connection again and review the paying workspace before approving. A key
                    stays in its issued workspace. To change an agent’s workspace, revoke its old
                    authorization and sign in again with the intended selection.
                  </p>
                </details>
                <details>
                  <summary>Local login expired or was interrupted</summary>
                  <p>
                    Run <code>opengen doctor</code> using the installed CLI. Sign in again when
                    expired or revoked. A stale profile lock requires checking that no OpenGen
                    process is active before removing it; never bypass token-reuse checks or share
                    the profile.
                  </p>
                </details>
                <details>
                  <summary>I want to disconnect</summary>
                  <p>
                    Revoke the connected app in OpenGen’s workspace, then remove its client
                    configuration. For OpenGen’s CLI, <code>opengen logout</code> revokes before
                    deleting the private profile. If revocation fails, keep the profile and retry.
                  </p>
                </details>
              </section>
            </>
          )}
          <AgentPromptBox
            prompt={buildClientAgentPrompt(client)}
            markdownUrl={`/docs/clients/${client.slug}.md`}
            pageMarkdown={renderClientPageMarkdown(client, origin)}
            label={`${client.name} setup agent prompt`}
          />
        </main>
      </DocsShell>
      <Footer />
    </>
  );
}
