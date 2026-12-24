import type { ReactNode } from 'react';
import { JsonLd, pageMetadata, siteOrigin } from '../../seo';
import { AgentPromptBox } from '../agent-prompt-box';
import { buildCollectionPageJsonLd } from '../docs-jsonld';
import { renderInlineMarkdown } from '../markdown-article';
import { RelatedArticles } from '../related-articles-list';
import { buildClientsHubAgentPrompt, renderClientsHubMarkdown } from './client-markdown';
import {
  AGENT_EVIDENCE_DATE,
  AGENT_REVIEW_DATE,
  UNTESTED_APPS_NOTE,
  agentClients,
} from './clients';
import { connectActions, otherAppAction } from './connect-actions';
import { ConnectCard, ConnectDetails } from './connect-cards';
import type { ConnectAssistant } from './connect-event';
import { freeImageNote } from './first-image';
import { connectChatgpt } from './guide-content';
import { CopyBlock, FreeLine, MainButton, ResultMock } from './guide-parts';
import { GuideShell } from './guide-shell';
import connect from './connect-cards.module.css';
import styles from './guide.module.css';

export const metadata = pageMetadata({
  title: 'Connect MCP, CLI & API to AI Agents | OpenGen',
  description:
    'Set up OpenGen with hosted assistants, local coding agents, the portable CLI or raw HTTP API. Inspect dated setup instructions and verification status.',
  path: '/docs/clients',
  markdownPath: '/docs/clients.md',
});

/** Shown open. Claude and ChatGPT have the large buttons, and the rest open when picked. */
const FEATURED: readonly ConnectAssistant[] = ['cursor', 'vscode', 'claude-code', 'codex'];

const Path = ({ title, children }: { title: string; children: ReactNode }) => (
  <div>
    <h3>{title}</h3>
    <p>{children}</p>
  </div>
);

export default function DocsClientsPage() {
  const origin = siteOrigin();
  const imageNote = freeImageNote();
  const actions = connectActions(origin);
  const claude = actions.find(({ id }) => id === 'claude')!;
  const chatgpt = actions.find(({ id }) => id === 'chatgpt')!;
  const featured = FEATURED.map((id) => actions.find((action) => action.id === id)!);
  const more = actions.filter(
    (action) => action !== claude && action !== chatgpt && !featured.includes(action),
  );

  return (
    <GuideShell>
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
      <header className={styles.hero} data-testid="guide-first-screen">
        <div className={styles.pitch}>
          <h1>Make images and video in the assistant you already use</h1>
          <p className={styles.lead}>
            Ask in your chat. It picks an OpenGen model and tells you the price before you pay.
          </p>
          <div className={styles.actions}>
            <div className={styles.pair}>
              <MainButton
                action={{
                  assistant: 'claude',
                  action: 'add',
                  label: claude.link!.label,
                  href: claude.link!.href,
                }}
                place="first_screen"
              />
              <MainButton action={connectChatgpt(chatgpt)} place="first_screen" />
            </div>
            <FreeLine />
          </div>
        </div>
        <ResultMock />
        <div className={styles.commands}>
          <p className={styles.hint}>
            ChatGPT needs a computer and a few more clicks.{' '}
            <a href="/docs/clients/chatgpt">See the steps</a>
          </p>
        </div>
      </header>

      <section className={styles.section} aria-labelledby="choose-agent">
        <h2 id="choose-agent">Pick another app</h2>
        <div className={connect.grid}>
          {featured.map((action) => (
            <ConnectCard key={action.id} action={action} />
          ))}
        </div>
        <h3 className={connect.group}>More apps</h3>
        <div className={`${connect.grid} ${connect.compact}`}>
          {[...more, otherAppAction(origin)].map((action) => (
            <ConnectDetails key={action.id} action={action} />
          ))}
        </div>
      </section>

      <section className={styles.section} aria-labelledby="ask-assistant">
        <h2 id="ask-assistant">Or ask your assistant to do it</h2>
        <p className={styles.sectionLead}>
          Paste this into any assistant. It compares prices, then asks before it connects.
        </p>
        <AgentPromptBox
          prompt={buildClientsHubAgentPrompt()}
          markdownUrl="/docs/clients.md"
          pageMarkdown={renderClientsHubMarkdown(origin)}
          label="OpenGen agent clients hub prompt"
        />
        <CopyBlock
          label="Only want models and prices? This address needs no sign-in."
          text={`${origin}/mcp/readonly`}
          copyLabel="Copy read-only URL"
          press={{ assistant: 'other', action: 'copy_address', place: 'hub' }}
        />
      </section>

      <section className={styles.section} id="connection-paths" aria-labelledby="answers-title">
        <h2 id="answers-title">Good to know</h2>
        <div className={styles.answers}>
          <Path title="What does it cost?">
            Adding OpenGen and looking up models and prices is free. You pay for what you make, and
            you see the price first.{' '}
            {imageNote
              ? renderInlineMarkdown(imageNote, origin)
              : 'To make something, connect your own provider keys (BYOK) or set up workspace credit on your gateway.'}
          </Path>
          <Path title="Assistants on the web">
            Add the address, sign in and choose the workspace that pays. There is nothing to
            install.
          </Path>
          <Path title="Assistants on your computer">
            They sign in through your browser too. OpenGen’s own command line keeps its sign-in in a
            private file on your computer.
          </Path>
          <Path title="Your own application">
            Create a separate, expiring <a href="/app/keys">API key</a>, with only the permissions
            that the job needs.
          </Path>
        </div>
      </section>

      <section className={styles.section}>
        <details className={styles.fold} id="support-matrix">
          <summary>What we have tested</summary>
          <h3 id="verification-note">
            Hosted gateway is live; client verification stays explicit.
          </h3>
          <p>
            Hosted sign-in, workspace billing, and live-verified official routes are live on{' '}
            <code>https://opengen.dev</code> (self-hosted gateways need their own configured
            identity and provider credentials). Third-party client guides were reviewed{' '}
            {AGENT_REVIEW_DATE} from official documentation; live checks through{' '}
            {AGENT_EVIDENCE_DATE} verified bounded live image generation and first-party{' '}
            <code>/media</code> PNG delivery (each <code>openai/gpt-image-2</code>, 1K low quality,
            ~$0.006 settled) in <code>ChatGPT web</code> (with live OAuth refresh-token rotation),{' '}
            <code>Claude web</code>, and <code>Grok Bot web</code> (both with live OAuth
            refresh-token rotation verified on <code>484d99f</code>), plus on commit{' '}
            <code>484d99f</code> bounded live image generation in <code>codex-cli 0.155.1</code>{' '}
            (with live OAuth refresh-token rotation) and source <code>apps/cli 0.1.2</code> (with
            published <code>@opengen-dev/cli 0.1.2</code> clean install, read-only commands, and
            logout revocation verified 2026-11-28), live OAuth login and MCP connection/6-tool
            discovery in <code>Hermes Agent v0.16.0</code>, live OAuth login and MCP connection in{' '}
            <code>Claude Code 2.1.301</code>, and live OAuth browser login and token exchange in{' '}
            <code>Muse Code 1.4.25</code>. Unexercised models and operations, upload/edit flows,
            authenticated <code>@opengen-dev/cli 0.1.5</code> login/generation (clean isolated
            install and unauthenticated catalog/pricing verified 2026-12-23), other clients
            (including desktop/mobile apps, Grok CLI, hosted <code>Meta Muse</code>,{' '}
            <code>Cursor</code>, <code>OpenClaw</code>, <code>OpenCode</code>, and <code>pi</code>
            ), token refresh in other clients (including OpenGen CLI), and billable runs in other
            clients remain unverified.
          </p>
          <h3 id="matrix-title">What has actually been checked?</h3>
          <p>
            Documentation reviewed {AGENT_REVIEW_DATE}. “Protocol fixtures” means synthetic requests
            against local code, without a real client, identity provider or generation charge.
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
                      <a href={client.source.url}>{client.source.label}</a>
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
            third-party client. {UNTESTED_APPS_NOTE}
          </p>
        </details>
      </section>

      <section className={styles.section} aria-labelledby="docs-title">
        <h2 id="docs-title">More from OpenGen</h2>
        <ul className={styles.links}>
          <li>
            <a href="/app">Open your workspace</a>
          </li>
          <li>
            <a href="/playground">Create in browser</a>
          </li>
          <li>
            <a href="/docs/guides/image-to-video">Turn your own picture into a video</a>
          </li>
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
        <RelatedArticles path="/docs/clients" className={styles.articles} />
      </section>
    </GuideShell>
  );
}
