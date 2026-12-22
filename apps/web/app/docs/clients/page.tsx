import { webEdition } from '@opengen/web-edition';
import { Footer } from '../../ui';
import { JsonLd, pageMetadata, siteOrigin } from '../../seo';
import { AgentPromptBox } from '../agent-prompt-box';
import { buildCollectionPageJsonLd } from '../docs-jsonld';
import { DocsShell } from '../docs-shell';
import { buildClientsHubAgentPrompt, renderClientsHubMarkdown } from './client-markdown';
import { AGENT_EVIDENCE_DATE, AGENT_REVIEW_DATE, agentClients } from './clients';
import { connectActions, otherAppAction } from './connect-actions';
import { ConnectCard, ConnectDetails } from './connect-cards';
import connect from './connect-cards.module.css';
import styles from './setup.module.css';
import { CopyButton } from '../../ui';

export const metadata = pageMetadata({
  title: 'Connect MCP, CLI & API to AI Agents | OpenGen',
  description:
    'Set up OpenGen with hosted assistants, local coding agents, the portable CLI or raw HTTP API. Inspect dated setup instructions and verification status.',
  path: '/docs/clients',
  markdownPath: '/docs/clients.md',
});

/** The first few are shown open. The rest stay closed until someone picks them. */
const FEATURED_APPS = 4;
const FEATURED_TERMINAL = 2;

const onThisPage = [
  ['choose-agent', 'Choose your client'],
  ['connection-paths', 'Connection paths'],
  ['verification-note', 'Verification scope'],
  ['support-matrix', 'Support evidence matrix'],
] as const;

export default function DocsClientsPage() {
  const origin = siteOrigin();
  const actions = connectActions(origin);
  const apps = actions.filter((action) => action.place === 'app');
  const terminal = actions.filter((action) => action.place === 'terminal');

  return (
    <>
      <JsonLd
        data={buildCollectionPageJsonLd({
          name: 'Connect your agent, CLI, and API clients to OpenGen',
          description:
            'Dated setup instructions and explicit interoperability evidence for connecting hosted assistants, local coding agents, and the OpenGen CLI.',
          path: '/docs/clients',
          breadcrumbs: [
            { name: 'OpenGen', path: '/' },
            { name: 'Docs', path: '/docs' },
            { name: 'Agent clients', path: '/docs/clients' },
          ],
          items: agentClients.map((client) => ({
            name: `${client.name} setup`,
            path: `/docs/clients/${client.slug}`,
          })),
        })}
      />
      <DocsShell activePath="/docs/clients" onThisPage={onThisPage}>
        <main className={styles.page}>
          <nav className={styles.breadcrumb} aria-label="Breadcrumb">
            <a href="/">OpenGen</a>
            <span aria-hidden="true">/</span>
            <a href="/docs">Docs</a>
            <span aria-hidden="true">/</span>
            <span>Agent clients</span>
          </nav>
          <header className={styles.hero}>
            <h1>Connect an agent</h1>
            <p>
              Pick your assistant below, then approve access in your browser. You choose the
              workspace, and nothing is generated until you ask for it.
            </p>
          </header>
          <section aria-labelledby="choose-agent">
            <h2 id="choose-agent">Choose your client</h2>
            <div className={connect.grid}>
              {apps.slice(0, FEATURED_APPS).map((action) => (
                <ConnectCard key={action.name} action={action} />
              ))}
            </div>
            <h3 className={connect.group}>More apps</h3>
            <div className={connect.grid}>
              {apps.slice(FEATURED_APPS).map((action) => (
                <ConnectDetails key={action.name} action={action} />
              ))}
              <ConnectDetails action={otherAppAction(origin)} />
            </div>
            <h3 className={connect.group}>In a terminal</h3>
            <div className={`${connect.grid} ${connect.wide}`}>
              {terminal.slice(0, FEATURED_TERMINAL).map((action) => (
                <ConnectCard key={action.name} action={action} />
              ))}
            </div>
            <div className={connect.grid}>
              {terminal.slice(FEATURED_TERMINAL).map((action) => (
                <ConnectDetails key={action.name} action={action} />
              ))}
            </div>
          </section>
          <section className={styles.matrixSection} aria-labelledby="ask-assistant">
            <h2 id="ask-assistant">Or ask your assistant to do it</h2>
            <p>Paste this into any assistant. It compares prices, then asks before it connects.</p>
            <AgentPromptBox
              prompt={buildClientsHubAgentPrompt()}
              markdownUrl="/docs/clients.md"
              pageMarkdown={renderClientsHubMarkdown(origin)}
              label="OpenGen agent clients hub prompt"
            />
            <p>Only want models and prices? This address needs no sign-in.</p>
            <div className={connect.copyLine}>
              <pre>
                <code>{origin}/mcp/readonly</code>
              </pre>
              <CopyButton text={`${origin}/mcp/readonly`} label="Copy read-only URL" />
            </div>
          </section>
          <div className={styles.actions}>
            <a className="button button-outline" href="/app">
              Open your workspace ↗
            </a>
            <a className={styles.textLink} href="/playground">
              Create in browser →
            </a>
          </div>
          <section
            id="connection-paths"
            className={styles.routes}
            aria-label="Choose your connection"
          >
            <div>
              <span className={styles.number}>01</span>
              <h2>Hosted assistant</h2>
              <p>
                Add the gateway’s MCP address in your client. Sign in and choose the workspace that
                pays. There’s no local installer.
              </p>
            </div>
            <div>
              <span className={styles.number}>02</span>
              <h2>Local agent</h2>
              <p>
                Use the client’s MCP OAuth support, or OpenGen’s portable CLI with browser login and
                a private local profile.
              </p>
            </div>
            <div>
              <span className={styles.number}>03</span>
              <h2>Your application</h2>
              <p>
                Create a separate expiring API key in your workspace. Keep its read/generate
                permissions limited to the job.
              </p>
            </div>
          </section>
          <section className={styles.notice} aria-labelledby="verification-note">
            <strong id="verification-note">
              Hosted gateway is live; client verification stays explicit.
            </strong>
            <p>
              Hosted sign-in, workspace billing, and live-verified official routes are live on{' '}
              <code>https://opengen.dev</code> (self-hosted gateways need their own configured
              identity and provider credentials). Third-party client guides were reviewed{' '}
              {AGENT_REVIEW_DATE} from official documentation; live checks through{' '}
              {AGENT_EVIDENCE_DATE} verified bounded live image generation and first-party{' '}
              <code>/media</code> PNG delivery (each <code>openai/gpt-image-2</code>, 1K low
              quality, ~$0.006 settled) in <code>ChatGPT web</code> (with live OAuth refresh-token
              rotation), <code>Claude web</code>, and <code>Grok Bot web</code> (both with live
              OAuth refresh-token rotation verified on <code>484d99f</code>), plus on commit{' '}
              <code>484d99f</code> bounded live image generation in <code>codex-cli 0.155.1</code>{' '}
              (with live OAuth refresh-token rotation) and source <code>apps/cli 0.1.2</code> (with
              published <code>@opengen-dev/cli 0.1.2</code> clean install, read-only commands, and
              logout revocation verified 2026-11-28), live OAuth login and MCP connection/6-tool
              discovery in <code>Hermes Agent v0.16.0</code>, live OAuth login and MCP connection in{' '}
              <code>Claude Code 2.1.301</code>, and live OAuth browser login and token exchange in{' '}
              <code>Muse Code 1.4.25</code>. Unexercised models and operations, upload/edit flows,
              authenticated <code>@opengen-dev/cli 0.1.4</code> login/generation (clean isolated
              install and unauthenticated catalog/pricing verified 2026-12-02), other clients
              (including desktop/mobile apps, Grok CLI, hosted <code>Meta Muse</code>,{' '}
              <code>Cursor</code>, <code>OpenClaw</code>, <code>OpenCode</code>, and <code>pi</code>
              ), token refresh in other clients (including OpenGen CLI), and billable runs in other
              clients remain unverified.
            </p>
            <p>
              {webEdition.features.billing ? (
                <>
                  New personal workspaces start with $0 managed credit — model discovery is free.{' '}
                  <a href="/billing">Add workspace credit ↗</a> or connect your own provider keys
                  when you are ready to generate.
                </>
              ) : (
                <>
                  Model discovery is free. Connect your own provider keys (BYOK) or configure
                  workspace credentials on your gateway when you are ready to generate.
                </>
              )}
            </p>
            <a href="#support-matrix">See the support matrix ↓</a>
            <p>
              Ready to use a private reference?{' '}
              <a href="/docs/guides/image-to-video">Follow the image-to-video walkthrough →</a>
            </p>
          </section>
          <section
            className={styles.matrixSection}
            id="support-matrix"
            aria-labelledby="matrix-title"
          >
            <h2 id="matrix-title">What has actually been checked?</h2>
            <p>
              Documentation reviewed {AGENT_REVIEW_DATE}. “Protocol fixtures” means synthetic
              requests against local code, without a real client, identity provider or generation
              charge.
            </p>
            <div className={styles.tableWrap}>
              <table className={styles.matrix}>
                <caption>OpenGen client support evidence as of {AGENT_EVIDENCE_DATE}</caption>
                <thead>
                  <tr>
                    <th scope="col">Client</th>
                    <th scope="col">Setup path</th>
                    <th scope="col">Documentation</th>
                    <th scope="col">Tested client / version / date</th>
                  </tr>
                </thead>
                <tbody>
                  {agentClients.map((client) => (
                    <tr key={client.slug}>
                      <th scope="row">
                        <a href={`/docs/clients/${client.slug}`}>{client.name}</a>
                      </th>
                      <td>{client.approach}</td>
                      <td>
                        <a href={client.source.url}>{client.source.label} ↗</a>
                      </td>
                      <td>
                        {client.verification?.matrixEvidence ??
                          (client.slug === 'cli'
                            ? 'Local fixtures only; deployed login unverified'
                            : 'None recorded — unverified')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className={styles.finePrint}>
              The OpenGen protocol fixtures cover PKCE/state, workspace consent, permission
              boundaries, token rotation/revocation and private profiles. They do not certify any
              third-party client. Apps without a row here follow their maker’s instructions, read on{' '}
              {AGENT_REVIEW_DATE}, and have not been tested.
            </p>
          </section>
        </main>
      </DocsShell>
      <Footer />
    </>
  );
}
