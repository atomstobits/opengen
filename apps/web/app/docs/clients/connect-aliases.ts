import type { ConnectAssistant } from './connect-event';

/** A card on the connect page, for an app that has no guide of its own. */
const card = (id: ConnectAssistant) => `/docs/clients#${id}`;

/** Names people and other sites use in links to a guide that is called something else here. */
const guideAliases = new Map<string, string>([
  ['claude-desktop', '/docs/clients/claude'],
  ['grok', '/docs/clients/grok-bot'],
  ['gemini', card('gemini')],
  ['vscode', card('vscode')],
  ['vs-code', card('vscode')],
  ['antigravity', card('antigravity')],
  ['windsurf', card('devin-desktop')],
]);

/** The closest guide or card for an address that has no guide. Null when nothing is close. */
export function resolveGuideAlias(pathname: string): string | null {
  const slug = /^\/docs\/clients\/([^/]+)\/?$/.exec(pathname)?.[1];
  return (slug && guideAliases.get(slug)) ?? null;
}

/**
 * The connection address with the marks around it copied along, such as `/mcp**` out of bold text
 * or `/mcp)` out of brackets. A letter or a digit makes it another address, so that stays as it is.
 */
export function isMistypedMcpAddress(pathname: string): boolean {
  try {
    return /^\/mcp(?:\/readonly)?[^\p{L}\p{N}/_-]+\/?$/u.test(decodeURIComponent(pathname));
  } catch {
    return /^\/mcp(?:\/readonly)?%+\/?$/.test(pathname);
  }
}
