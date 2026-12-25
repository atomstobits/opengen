import { renderWhenToUseOpenGenMarkdown } from '@media-router/docs';
import { mcpTools } from '../../.well-known/discovery';
import { publicSetupPrompt } from '../../agent-setup-prompt';
import {
  actionsForGuide,
  connectActions,
  mcpAddress,
  otherAppAction,
  renderConnectActionsMarkdown,
} from './connect-actions';
import {
  AGENT_EVIDENCE_DATE,
  AGENT_REVIEW_DATE,
  UNTESTED_APPS_NOTE,
  agentClients,
  agentSetupPrompt,
  type AgentClient,
} from './clients';
import { clientExample, firstPrompt, freeImageMarkdown } from './first-image';
import { guideContent } from './guide-content';
import { relatedArticlesMarkdown } from '../related-articles';

export function buildClientsHubAgentPrompt(): string {
  return publicSetupPrompt('{{ORIGIN}}');
}

/** Connects the assistant, then ends at a first image. Both text copies of a guide use it. */
export function buildClientAgentPrompt(client: AgentClient): string {
  if (client.publicDiscoveryOnly) return agentSetupPrompt(client, '{{ORIGIN}}');
  const connect =
    client.slug === 'cli'
      ? 'Read {{ORIGIN}}/docs/clients/cli.md. Ask before installing anything, and let me sign in with `opengen login` in my own terminal.'
      : `Read {{ORIGIN}}/docs/clients/${client.slug}.md and connect to OpenGen MCP at {{ORIGIN}}/mcp. Reuse an existing connection. Show the command you run and ask before changing anything else. Wait while I approve access in my browser.`;
  return `${connect} Never ask for passwords or keys.\n${firstPrompt(client, '{{ORIGIN}}')}`;
}

export function renderClientsHubMarkdown(origin: string): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  const prompt = buildClientsHubAgentPrompt().replaceAll('{{ORIGIN}}', cleanOrigin);
  const lines = [
    '# Connect your agent, CLI, or API to OpenGen',
    '',
    `> Dated setup instructions and explicit verification evidence (documentation reviewed ${AGENT_REVIEW_DATE}, live checks through ${AGENT_EVIDENCE_DATE}) for hosted assistants, local coding agents, and the portable CLI.`,
    '',
    '## Add OpenGen to your assistant',
    '',
    renderConnectActionsMarkdown([...connectActions(cleanOrigin), otherAppAction(cleanOrigin)]),
    '',
    renderWhenToUseOpenGenMarkdown(cleanOrigin),
    '',
    '## Agent Prompt',
    '',
    '```text',
    prompt,
    '```',
    ...freeImageMarkdown(cleanOrigin),
    '',
    '## Supported Clients & Evidence Matrix',
    '',
    '| Client | Category | Setup Path | Verification Status | Guide |',
    '| --- | --- | --- | --- | --- |',
    ...agentClients.map(
      (client) =>
        `| ${client.name} | ${client.kind} | ${client.approach} | ${client.verification?.cardLabel ?? 'Client verification pending'} | ${cleanOrigin}/docs/clients/${client.slug}.md |`,
    ),
    '',
    UNTESTED_APPS_NOTE,
    '',
    `Remote MCP endpoint: ${cleanOrigin}/mcp (all ${mcpTools().length} tools, OAuth) · ${cleanOrigin}/mcp/readonly (4 public zero-auth tools when unauthenticated; all 13 read-only tools with read auth).`,
  ];
  const articles = relatedArticlesMarkdown('/docs/clients', cleanOrigin);
  if (articles) lines.push('', articles);
  return lines.join('\n');
}

export function renderClientPageMarkdown(client: AgentClient, origin: string): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  const reviewedAt = client.reviewedAt ?? AGENT_REVIEW_DATE;
  const prompt = buildClientAgentPrompt(client).replaceAll('{{ORIGIN}}', cleanOrigin);
  const snippet = client.snippet?.(cleanOrigin);
  const secondarySnippet = clientExample(client, cleanOrigin);
  const actions = actionsForGuide(client.slug, cleanOrigin);

  const lines = [
    `# ${guideContent(client).heading}`,
    '',
    `> ${client.summary}`,
    '',
    renderConnectActionsMarkdown(actions, '##'),
    '',
    '## Agent Prompt',
    '',
    '```text',
    prompt,
    '```',
    ...(client.publicDiscoveryOnly ? [] : freeImageMarkdown(cleanOrigin)),
    '',
    `- Category: ${client.kind}`,
    `- Setup path: ${client.approach}`,
    `- Verification status: ${client.verification?.badge ?? 'VERIFICATION PENDING'}`,
    `- Documentation reviewed: ${reviewedAt}`,
    `- Primary reference: ${client.source.label} (${client.source.url})`,
    '',
    '## Setup Steps',
    '',
    ...client.steps.map((step, index) => `${index + 1}. ${step}`),
    '',
  ];

  const address = mcpAddress(cleanOrigin);
  if (
    !client.publicDiscoveryOnly &&
    client.slug !== 'cli' &&
    !actions.some((action) => action.copy?.text === address)
  ) {
    lines.push('## Remote MCP Endpoint', '', '```text', address, '```', '');
  }

  if (snippet && !actions.some((action) => action.copy?.text === snippet.code)) {
    lines.push(`## ${snippet.label}`, '', '```text', snippet.code, '```', '');
  }

  if (secondarySnippet) {
    lines.push(`## ${secondarySnippet.label}`, '', '```text', secondarySnippet.code, '```', '');
  }

  lines.push(
    '## Verification Evidence & Caution',
    '',
    client.caution,
    '',
    client.verification?.detailEvidence ?? 'None recorded. Not verified end to end.',
  );
  const articles = relatedArticlesMarkdown(`/docs/clients/${client.slug}`, cleanOrigin);
  if (articles) lines.push('', articles);

  return lines.join('\n');
}
