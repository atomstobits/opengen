/**
 * Which assistant asks for access, for counting only.
 *
 * An app that registers picks its own name, so this is what the app says it is, not proof. Never use
 * it to allow, refuse or price anything. The answer is always one of these words and never text that
 * an app sent, because people put their own names in the names of their apps.
 */
export const assistantFamilies = [
  'claude',
  'claude_code',
  'chatgpt',
  'codex',
  'cursor',
  'vscode',
  'windsurf',
  'grok',
  'muse',
  'gemini',
  'antigravity',
  'opencode',
  'goose',
  'zed',
  'hermes',
  'openclaw',
  'pi',
  'opengen_cli',
  'other',
] as const;
export type AssistantFamily = (typeof assistantFamilies)[number];

/** The addresses of the documents that these apps publish about themselves. */
const documents: [RegExp, AssistantFamily][] = [
  [/^https:\/\/claude\.ai\/oauth\/mcp-oauth-client-metadata$/, 'claude'],
  [/^https:\/\/claude\.ai\/oauth\/claude-code-client-metadata$/, 'claude_code'],
  [/^https:\/\/chatgpt\.com\/oauth\/client\.json$/, 'chatgpt'],
  // Codex puts the ID of its callback in the address when it has one.
  [/^https:\/\/chatgpt\.com\/oauth\/codex\/(?:[^/]+\/)?client\.json$/, 'codex'],
  [/^https:\/\/vscode\.dev\/oauth\/client-metadata\.json$/, 'vscode'],
];
/**
 * The names apps give, with the more exact ones first: "Claude Code (opengen)" is Claude Code, and
 * "OpenAI Codex" is Codex. Names that are also everyday words must match in full.
 */
const names: [RegExp, AssistantFamily][] = [
  [/\bclaude code\b/, 'claude_code'],
  [/\bclaude\b/, 'claude'],
  [/\bcodex\b/, 'codex'],
  [/\b(?:chatgpt|openai)\b/, 'chatgpt'],
  [/\bcursor\b/, 'cursor'],
  [/\bwindsurf\b/, 'windsurf'],
  [/\b(?:vs ?code|visual studio code)\b/, 'vscode'],
  [/\bgrok\b/, 'grok'],
  [/\bmuse\b/, 'muse'],
  [/\bgemini\b/, 'gemini'],
  [/\bantigravity\b/, 'antigravity'],
  [/\bopencode\b/, 'opencode'],
  [/\bhermes agent\b/, 'hermes'],
  [/\bopenclaw\b/, 'openclaw'],
  [/^goose$/, 'goose'],
  [/^zed$/, 'zed'],
  [/^pi$/, 'pi'],
  [/^opengen cli$/, 'opengen_cli'],
];
/** Where these assistants take a person after signing in. */
const redirectHosts = new Map<string, AssistantFamily>([
  ['claude.ai', 'claude'],
  ['claude.com', 'claude'],
  ['chatgpt.com', 'chatgpt'],
  ['cursor.com', 'cursor'],
  ['www.cursor.com', 'cursor'],
  ['vscode.dev', 'vscode'],
  ['insiders.vscode.dev', 'vscode'],
  ['antigravity.google', 'antigravity'],
]);
const ownComputer = ['localhost', '127.0.0.1', '[::1]'];

const hostOf = (address = '') => (URL.canParse(address) ? new URL(address).hostname : '');

export function assistantFamily(app: {
  clientId?: string;
  name?: string;
  redirectUri?: string;
}): AssistantFamily {
  const { clientId = '', name = '', redirectUri } = app;
  const plainName = name
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');
  return (
    documents.find(([address]) => address.test(clientId))?.[1] ??
    names.find(([pattern]) => pattern.test(plainName))?.[1] ??
    redirectHosts.get(hostOf(redirectUri)) ??
    'other'
  );
}
/** The host of a redirect address if it is one of the hosts above or the person's own computer. */
export function assistantRedirectHost(redirectUri?: string): string {
  const host = hostOf(redirectUri);
  return redirectHosts.has(host) || ownComputer.includes(host) ? host : 'other';
}
