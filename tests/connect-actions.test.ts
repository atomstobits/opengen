import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  connectActions,
  connectCommand,
  mcpServersJson,
  otherAppAction,
} from '../apps/web/app/docs/clients/connect-actions';
import {
  renderClientPageMarkdown,
  renderClientsHubMarkdown,
} from '../apps/web/app/docs/clients/client-markdown';
import { agentClients, findAgentClient } from '../apps/web/app/docs/clients/clients';

const origins = ['https://opengen.dev', 'https://gateway.example:8443'];

/** Everything an action would hand to an assistant, decoded. */
function payload(action: ReturnType<typeof connectActions>[number]): string {
  const parts = [action.copy?.text ?? '', ...(action.steps ?? [])];
  if (action.link) {
    const url = new URL(action.link.href);
    parts.push(decodeURIComponent(url.href));
    const config = url.searchParams.get('config');
    if (config) parts.push(Buffer.from(config, 'base64').toString('utf8'));
  }
  return parts.join('\n');
}

describe('connect actions', () => {
  it.each(origins)('gives every listed assistant one way to add %s', (origin) => {
    const actions = connectActions(origin);
    expect(new Set(actions.map((action) => action.name)).size).toBe(actions.length);
    for (const client of agentClients) {
      expect(
        actions.filter((action) => action.guide === client.slug),
        client.name,
      ).not.toHaveLength(0);
    }
    for (const action of actions) {
      if (action.guide) expect(findAgentClient(action.guide), action.name).toBeDefined();
      // A button, something to copy, or both. Never a card that only describes.
      expect(Boolean(action.link || action.copy), action.name).toBe(true);
      expect(action.then, action.name).toMatch(/\.$/);
    }
  });

  it.each(origins)('points every action at %s and no other gateway', (origin) => {
    for (const action of [...connectActions(origin), otherAppAction(origin)]) {
      const text = payload(action);
      expect(text, action.name).toContain(origin);
      if (origin !== 'https://opengen.dev')
        expect(text, action.name).not.toMatch(/https:\/\/opengen\.dev/);
      // Signing in happens in the browser, so nothing here may ask for or carry a secret.
      expect(text, action.name).not.toMatch(/bearer|authorization|api[_ -]?key|token|secret/i);
    }
  });

  it('fills in the link each app expects', () => {
    const byName = new Map(
      connectActions('https://opengen.dev').map((action) => [action.name, action]),
    );
    const link = (name: string) => new URL(byName.get(name)!.link!.href);

    const claude = link('Claude');
    expect(claude.origin + claude.pathname).toBe('https://claude.ai/customize/connectors');
    expect(Object.fromEntries(claude.searchParams)).toEqual({
      modal: 'add-custom-connector',
      connectorName: 'OpenGen',
      connectorUrl: 'https://opengen.dev/mcp',
    });

    const cursor = link('Cursor');
    expect(cursor.href).toMatch(/^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?/);
    expect(cursor.searchParams.get('name')).toBe('opengen');
    expect(JSON.parse(atob(cursor.searchParams.get('config')!))).toEqual({
      url: 'https://opengen.dev/mcp',
    });

    const vscode = link('VS Code');
    expect(vscode.href).toMatch(/^vscode:mcp\/install\?/);
    expect(JSON.parse(decodeURIComponent(vscode.search.slice(1)))).toEqual({
      name: 'opengen',
      type: 'http',
      url: 'https://opengen.dev/mcp',
    });
  });

  it('puts Claude first, then Cursor', () => {
    expect(
      connectActions('https://opengen.dev')
        .filter((action) => action.link?.adds)
        .slice(0, 2)
        .map((action) => action.name),
    ).toEqual(['Claude', 'Cursor']);
  });

  it('only offers Instinct the public address until a sign-in is known to work', () => {
    const instinct = connectActions('https://opengen.dev').find(
      (action) => action.guide === 'instinct',
    )!;
    expect(payload(instinct)).toContain('https://opengen.dev/mcp/readonly');
    expect(payload(instinct)).not.toMatch(/\/mcp(?!\/readonly)/);
  });

  it('gives assistants reading the Markdown the same actions as the page', () => {
    for (const origin of origins) {
      const hub = renderClientsHubMarkdown(origin);
      for (const action of [...connectActions(origin), otherAppAction(origin)]) {
        expect(hub).toContain(action.name);
        if (action.link) expect(hub, action.name).toContain(action.link.href);
        if (action.copy) expect(hub, action.name).toContain(action.copy.text);
        if (!action.guide) continue;
        const page = renderClientPageMarkdown(findAgentClient(action.guide)!, origin);
        if (action.link) expect(page, action.name).toContain(action.link.href);
        if (action.copy) expect(page, action.name).toContain(action.copy.text);
      }
    }
  });

  it('keeps the public MCP guide on the same commands', () => {
    const guide = readFileSync(
      new URL('../packages/docs/content/docs/mcp.md', import.meta.url),
      'utf8',
    );
    const block = (tab: string) =>
      guide.match(new RegExp('```\\w+ tab="' + tab + '"\\n([\\s\\S]*?)\\n```'))?.[1];
    expect(block('Claude Code')).toBe(connectCommand('claude-code', '{{ORIGIN}}'));
    expect(block('Codex')).toBe(connectCommand('codex', '{{ORIGIN}}'));
    expect(block('Cursor')).toBe(mcpServersJson('opengen', '{{ORIGIN}}/mcp'));
  });
});
