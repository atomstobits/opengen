import { renderWhenToUseOpenGenMarkdown } from '@media-router/docs';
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

export function buildClientsHubAgentPrompt(): string {
  return publicSetupPrompt('{{ORIGIN}}');
}

export function buildClientAgentPrompt(client: AgentClient): string {
  if (client.publicDiscoveryOnly) return agentSetupPrompt(client, '{{ORIGIN}}');
  if (client.slug === 'cli') {
    return `Read {{ORIGIN}}/docs/clients/cli.md.
Use the OpenGen CLI (@opengen-dev/cli) to run \`opengen doctor\`, inspect \`openai/gpt-image-2\` for \`text-to-image\` and its published pricing for a 1K low-quality studio product photo of a matte ceramic teapot on dark slate, confirm the paying workspace and maxCostMicros spend cap, and wait for my approval before running \`opengen generate\` with a saved Idempotency-Key.`;
  }
  return `Read {{ORIGIN}}/docs/clients/${client.slug}.md and connect to OpenGen MCP at {{ORIGIN}}/mcp.
Check my OpenGen workspace balance, inspect \`openai/gpt-image-2\` for \`text-to-image\` and its published pricing for a 1K low-quality studio product photo of a matte ceramic teapot on dark slate, confirm the route and maxCostMicros spend cap, and wait for my approval before generating.`;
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
    `Remote MCP endpoint: ${cleanOrigin}/mcp (full 21 tools, OAuth) · ${cleanOrigin}/mcp/readonly (4 public zero-auth tools when unauthenticated; all 11 read-only tools with read auth).`,
  ];
  return lines.join('\n');
}

export function renderClientPageMarkdown(client: AgentClient, origin: string): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  const reviewedAt = client.reviewedAt ?? AGENT_REVIEW_DATE;
  const prompt = buildClientAgentPrompt(client).replaceAll('{{ORIGIN}}', cleanOrigin);
  const snippet = client.snippet?.(cleanOrigin);
  const secondarySnippet = client.secondarySnippet?.(cleanOrigin);
  const actions = actionsForGuide(client.slug, cleanOrigin);

  const lines = [
    `# Create with ${client.name}`,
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

  return lines.join('\n');
}
