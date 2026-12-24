import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MCP_URL_RESCUE_VARY_HEADER } from '@media-router/contracts';
import { proxy } from '../apps/web/proxy';
import { findAgentClient } from '../apps/web/app/docs/clients/clients';
import { connectActions } from '../apps/web/app/docs/clients/connect-actions';

const ORIGIN = 'https://opengen.dev';
const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8';
const open = (path: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
  proxy(
    new NextRequest(ORIGIN + path, {
      method: init.method ?? 'GET',
      headers: init.headers ?? { accept: BROWSER },
    }),
  );
const target = (response: Response) => {
  const location = response.headers.get('location');
  return location === null ? null : location.replace(ORIGIN, '');
};

beforeEach(() => vi.stubEnv('OPENGEN_PUBLIC_URL', ORIGIN));
afterEach(() => vi.unstubAllEnvs());

describe('links to the connect pages that used to fail', () => {
  it.each([
    ['/docs/clients/claude-desktop', '/docs/clients/claude'],
    ['/docs/clients/grok', '/docs/clients/grok-bot'],
    ['/docs/clients/gemini', '/docs/clients#gemini'],
    ['/docs/clients/vscode', '/docs/clients#vscode'],
    ['/docs/clients/vs-code', '/docs/clients#vscode'],
    ['/docs/clients/antigravity', '/docs/clients#antigravity'],
    ['/docs/clients/windsurf', '/docs/clients#devin-desktop'],
    ['/docs/clients/windsurf/', '/docs/clients#devin-desktop'],
  ])('sends %s to %s for now', (from, to) => {
    const response = open(from);
    // Temporary, so a guide can still be written at that address.
    expect(response.status).toBe(307);
    expect(target(response)).toBe(to);
    // The target is a guide or a card on the hub, never another dead end.
    const [path, card] = to.split('#');
    const slug = path!.replace('/docs/clients', '').slice(1);
    if (slug) expect(findAgentClient(slug)).toBeDefined();
    if (card) expect(connectActions(ORIGIN).map(({ id }) => id)).toContain(card);
  });

  it('keeps where the visitor came from', () => {
    expect(target(open('/docs/clients/vscode?utm_source=x'))).toBe(
      '/docs/clients?utm_source=x#vscode',
    );
  });

  it('leaves real guides and unknown names alone', () => {
    for (const path of ['/docs/clients', '/docs/clients/claude', '/docs/clients/nothing'])
      expect(open(path).headers.get('location'), path).toBeNull();
  });

  it.each([
    '/mcp**',
    '/mcp*',
    '/mcp.',
    '/mcp)',
    '/mcp%22',
    '/mcp`',
    '/mcp%E2%80%9D',
    '/mcp/readonly**',
    '/mcp**/',
    '/mcp%',
    '/mcp/readonly%',
  ])('forgives the characters copied after the address: %s', (path) => {
    const response = open(path);
    expect(response.status).toBe(307);
    // Next answers 500 when its proxy sends a relative address.
    expect(response.headers.get('location')).toMatch(/^https?:\/\//);
    expect(target(response)).toBe('/docs/clients');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('vary')).toBe(MCP_URL_RESCUE_VARY_HEADER);
  });

  it('changes nothing for assistants or for the address itself', () => {
    for (const path of ['/mcp**', '/mcp', '/mcp/readonly', '/mcp/readonly**']) {
      for (const init of [
        { method: 'POST' },
        { method: 'POST', headers: { accept: 'application/json, text/event-stream' } },
        { headers: { accept: '*/*' } },
        { headers: { accept: 'text/event-stream' } },
        { headers: { accept: BROWSER, authorization: 'Bearer token' } },
      ])
        expect(
          open(path, init).headers.get('location'),
          `${path} ${JSON.stringify(init)}`,
        ).toBeNull();
    }
    // The exact address keeps its own answer, which already sends people to the connect page.
    for (const path of [
      '/mcp',
      '/mcp/',
      '/mcp/readonly',
      '/mcpx',
      '/mcp-server',
      '/mcp.json',
      '/mcp/other',
    ])
      expect(open(path).headers.get('location'), path).toBeNull();
    expect(open('/docs/clients/vscode', { method: 'POST' }).headers.get('location')).toBeNull();
  });
});
