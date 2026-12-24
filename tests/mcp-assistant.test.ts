import { describe, expect, it } from 'vitest';
import {
  assistantFamilies,
  assistantFamily,
  assistantRedirectHost,
} from '../packages/engine/src/mcp-assistant';

const registered = (name: string, redirectUri = 'http://127.0.0.1:59158/callback') =>
  assistantFamily({ clientId: 'og_client_2f0c', name, redirectUri });

describe('which assistant a sign-in belongs to', () => {
  it('knows the assistants that publish a document by its address, whatever the document says', () => {
    for (const [clientId, family] of Object.entries({
      'https://claude.ai/oauth/mcp-oauth-client-metadata': 'claude',
      'https://claude.ai/oauth/claude-code-client-metadata': 'claude_code',
      'https://chatgpt.com/oauth/client.json': 'chatgpt',
      'https://chatgpt.com/oauth/codex/client.json': 'codex',
      // Codex uses an address of this form when its callback has an ID of its own.
      'https://chatgpt.com/oauth/codex/cb_123/client.json': 'codex',
      'https://vscode.dev/oauth/client-metadata.json': 'vscode',
    }))
      expect(
        assistantFamily({
          clientId,
          name: 'A new name',
          redirectUri: 'http://localhost:1/callback',
        }),
        clientId,
      ).toBe(family);
  });

  it('knows the names that assistants register', () => {
    for (const [name, family] of Object.entries({
      Claude: 'claude',
      'Claude Code': 'claude_code',
      'Claude Code (opengen)': 'claude_code',
      'claude-code': 'claude_code',
      ChatGPT: 'chatgpt',
      OpenAI: 'chatgpt',
      Codex: 'codex',
      'OpenAI Codex': 'codex',
      'codex-cli': 'codex',
      Cursor: 'cursor',
      'Visual Studio Code': 'vscode',
      'Visual Studio Code - Insiders': 'vscode',
      'VS Code': 'vscode',
      VSCode: 'vscode',
      Windsurf: 'windsurf',
      Grok: 'grok',
      'Grok Bot': 'grok',
      'Muse Code': 'muse',
      'OpenGen CLI': 'opengen_cli',
      'Gemini CLI MCP Client': 'gemini',
      opencode: 'opencode',
      OpenCode: 'opencode',
      goose: 'goose',
      Zed: 'zed',
      'Hermes Agent': 'hermes',
      'OpenClaw MCP': 'openclaw',
      pi: 'pi',
      '  CURSOR  ': 'cursor',
    }))
      expect(registered(name), name).toBe(family);
  });

  it('answers "other" for a name it does not know, and never repeats it', () => {
    for (const name of [
      "Alice Smith's personal assistant",
      'person@example.invalid',
      'Illustrated Reader Trial',
      'MCP client',
      '',
      // Parts of longer words, and words that many other apps use.
      'Precursor Labs',
      'Museum guide',
      'Raspberry Pi helper',
      'Mother Goose stories',
      'constructor',
      '__proto__',
    ])
      expect(registered(name), name).toBe('other');
    for (const name of ['Claude', "Alice Smith's personal assistant", 'Cursor for Bob'])
      expect(assistantFamilies).toContain(registered(name));
  });

  it('goes by where the sign-in returns to when the name says nothing', () => {
    for (const [redirectUri, family] of Object.entries({
      'https://claude.ai/api/mcp/auth_callback': 'claude',
      'https://claude.com/api/mcp/auth_callback': 'claude',
      'https://chatgpt.com/connector_platform_oauth_redirect': 'chatgpt',
      'https://www.cursor.com/agents/mcp/oauth/callback': 'cursor',
      'https://vscode.dev/redirect': 'vscode',
      'https://insiders.vscode.dev/redirect': 'vscode',
      'https://antigravity.google/oauth-callback': 'antigravity',
      'https://claude.ai.evil.example/callback': 'other',
      'https://notclaude.ai/callback': 'other',
      'http://localhost:8787/callback': 'other',
      'not an address': 'other',
    }))
      expect(registered('My helper', redirectUri), redirectUri).toBe(family);
    expect(assistantFamily({})).toBe('other');
  });

  it('names the host of a redirect address only when it is on the list', () => {
    for (const [redirectUri, host] of Object.entries({
      'https://claude.ai/api/mcp/auth_callback': 'claude.ai',
      'https://chatgpt.com/connector_platform_oauth_redirect': 'chatgpt.com',
      'http://localhost:8787/callback': 'localhost',
      'http://127.0.0.1:59158/callback': '127.0.0.1',
      'http://[::1]:59158/callback': '[::1]',
      'https://alice-smith.example/callback': 'other',
      'https://claude.ai.evil.example/callback': 'other',
      'https://constructor/callback': 'other',
      'not an address': 'other',
    }))
      expect(assistantRedirectHost(redirectUri), redirectUri).toBe(host);
    expect(assistantRedirectHost(undefined)).toBe('other');
  });
});
