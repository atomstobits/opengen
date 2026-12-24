/**
 * The one place that knows how each assistant adds OpenGen: a link the maker documents, a command
 * to copy, or the address and where to paste it. Screens, guides and Markdown all read from here.
 */

import type { ConnectAssistant } from './connect-event';

/** When the makers' own instructions were last read. Reading them is not a connection test. */
export const CONNECT_REVIEW_DATE = '2026-12-22';

export type ConnectAction = {
  /** A fixed name: the card's address on the connect page, and what presses are counted under. */
  id: ConnectAssistant;
  name: string;
  /** Slug of our guide in clients.ts. */
  guide?: string;
  /** The maker's instructions, for apps without a guide here. */
  docs?: string;
  place: 'app' | 'terminal';
  /** `adds` means the link fills OpenGen in. Otherwise it only opens the right screen. */
  link?: { label: string; href: string; adds: boolean };
  copy?: { label: string; text: string };
  steps?: string[];
  then: string;
};

export const mcpAddress = (origin: string) => `${origin}/mcp`;

const addCommands = {
  'claude-code': (name: string, url: string) =>
    `claude mcp add --transport http --scope user ${name} ${url}`,
  codex: (name: string, url: string) => `codex mcp add ${name} --url ${url}`,
  muse: (name: string, url: string) => `muse mcp add ${name} --url ${url} --user`,
  opencode: (name: string, url: string) => `opencode mcp add ${name} --url ${url}`,
  pi: (name: string, url: string) => `pi mcp add ${name} --url ${url}`,
  openclaw: (name: string, url: string) =>
    `openclaw mcp add ${name} --url ${url} --transport streamable-http --auth oauth`,
  hermes: (name: string, url: string) => `hermes mcp add ${name} --url ${url} --auth oauth`,
  grok: (name: string, url: string) => `grok mcp add --transport http ${name} ${url}`,
  antigravity: (name: string, url: string) => `agy mcp add --type http ${name} ${url}`,
  gemini: (name: string, url: string) =>
    `gemini mcp add --scope user --transport http ${name} ${url}`,
};
export type CommandClient = keyof typeof addCommands;

// Codex, Hermes, Grok, Antigravity and Gemini start or offer sign-in themselves.
const signInCommands: Partial<Record<CommandClient, string>> = {
  'claude-code': 'claude mcp login opengen',
  muse: 'muse mcp login opengen',
  opencode: 'opencode mcp auth opengen',
  pi: 'pi mcp login opengen',
  openclaw: 'openclaw mcp login opengen',
};

/** Codex opens sign-in during add, so its command has no second line to fall back on. */
export const CODEX_SIGN_IN_FALLBACK = 'If no sign-in page opens, run codex mcp login opengen.';

export function addServerCommand(client: CommandClient, name: string, url: string): string {
  return addCommands[client](name, url);
}

/** Everything to paste in a terminal, including sign-in where the client needs a second command. */
export function connectCommand(client: CommandClient, origin: string): string {
  return [addServerCommand(client, 'opengen', mcpAddress(origin)), signInCommands[client]]
    .filter(Boolean)
    .join('\n');
}

export function mcpServersJson(name: string, url: string): string {
  return JSON.stringify({ mcpServers: { [name]: { url } } }, null, 2);
}

export function connectActions(origin: string): ConnectAction[] {
  const url = mcpAddress(origin);
  const encode = encodeURIComponent;
  const address = { label: 'Copy address', text: url };
  const settings = { label: 'Copy settings', text: mcpServersJson('opengen', url) };
  const command = (client: CommandClient) => {
    const text = connectCommand(client, origin);
    return { label: text.includes('\n') ? 'Copy commands' : 'Copy command', text };
  };
  const config = encode(btoa(JSON.stringify({ url })));
  const vscode = JSON.stringify({ name: 'opengen', type: 'http', url });

  return [
    {
      id: 'claude',
      name: 'Claude',
      guide: 'claude',
      place: 'app',
      link: {
        label: 'Add to Claude',
        href: `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=OpenGen&connectorUrl=${encode(url)}`,
        adds: true,
      },
      copy: address,
      then: 'Select Add, then Connect, and approve access in your browser. A free Claude plan holds one custom connector. On Team and Enterprise, an owner adds it first.',
    },
    {
      id: 'chatgpt',
      name: 'ChatGPT',
      guide: 'chatgpt',
      place: 'app',
      link: { label: 'Open ChatGPT plugins', href: 'https://chatgpt.com/plugins', adds: false },
      copy: address,
      steps: [
        'In ChatGPT on the web, select the plus button, then Add custom MCP server. If it’s missing, your plan or workspace doesn’t allow it yet.',
        'Name it OpenGen, paste the address and choose OAuth.',
        'Accept the notice, select Create as a plugin, then install it from your plugins.',
      ],
      then: 'Approve access in your browser, then type @OpenGen in a new chat.',
    },
    {
      id: 'cursor',
      name: 'Cursor',
      guide: 'cursor',
      place: 'app',
      link: {
        label: 'Add to Cursor',
        href: `cursor://anysphere.cursor-deeplink/mcp/install?name=opengen&config=${config}`,
        adds: true,
      },
      copy: settings,
      then: 'Confirm in Cursor, then approve access in your browser. The button also works in Grok Build, Cursor’s new name. If nothing opens, add the opengen entry to ~/.cursor/mcp.json and keep your other servers.',
    },
    {
      id: 'vscode',
      name: 'VS Code',
      docs: 'https://code.visualstudio.com/docs/agent-customization/mcp-servers',
      place: 'app',
      link: {
        label: 'Add to VS Code',
        href: `vscode:mcp/install?${encode(vscode)}`,
        adds: true,
      },
      copy: address,
      then: 'Select Install, then approve access when the sign-in page opens. Needs GitHub Copilot and VS Code 1.101 or later. If nothing opens, run MCP: Add Server from the Command Palette, choose HTTP and paste the address.',
    },
    {
      id: 'grok',
      name: 'Grok',
      docs: 'https://docs.grok.com/grok/connectors',
      place: 'app',
      link: { label: 'Open Grok connectors', href: 'https://grok.com/connectors', adds: false },
      copy: address,
      steps: ['Select New Connector, then Custom.', 'Paste the address.'],
      then: 'Approve access in your browser. On Business and Enterprise, an admin adds it first.',
    },
    {
      id: 'grok-bot',
      name: 'Grok Bot',
      guide: 'grok-bot',
      place: 'app',
      copy: address,
      steps: [
        'In the Grok Bot desktop app, open Connect apps, then Add a custom connector.',
        'Name it OpenGen, choose Remote HTTPS and paste the address. Leave the other fields empty.',
        'Select Add plugin, then Authenticate.',
      ],
      then: 'Approve access in your browser.',
    },
    {
      id: 'lm-studio',
      name: 'LM Studio',
      docs: 'https://lmstudio.ai/docs/app/mcp',
      place: 'app',
      link: {
        label: 'Add to LM Studio',
        href: `https://lmstudio.ai/install-mcp?name=opengen&config=${config}`,
        adds: true,
      },
      copy: settings,
      then: 'Confirm in LM Studio, then approve access in your browser. Needs LM Studio 0.4.10 or later. If nothing opens, choose Install, then Edit mcp.json in the Program tab. Add the opengen entry and keep your other servers.',
    },
    {
      id: 'goose',
      name: 'Goose',
      docs: 'https://github.com/aaif-goose/goose/blob/main/documentation/docs/getting-started/using-extensions.md',
      place: 'app',
      link: {
        label: 'Add to Goose',
        href: `goose://extension?url=${encode(url)}&type=streamable_http&id=opengen&name=OpenGen&description=${encode('Image, video and audio generation')}`,
        adds: true,
      },
      copy: address,
      then: 'Confirm in Goose Desktop, then start a new chat. Approve access when your browser opens.',
    },
    {
      id: 'zed',
      name: 'Zed',
      docs: 'https://zed.dev/docs/ai/mcp',
      place: 'app',
      copy: address,
      steps: [
        'Open Settings, then AI, then MCP Servers.',
        'Select Add Server, then Add Remote Server. Name it opengen and paste the address.',
        'Select Authenticate.',
      ],
      then: 'Approve access in your browser. The dot beside opengen turns green.',
    },
    {
      id: 'jetbrains',
      name: 'JetBrains IDEs',
      docs: 'https://www.jetbrains.com/help/air/air-in-ides-extend-agent-capabilities.html',
      place: 'app',
      copy: settings,
      steps: [
        'Open Settings, then AI, then Air, then MCP Servers, and select Edit MCPs.',
        'Add the opengen entry, keep your other servers and save.',
        'Back in Settings, reload the list and select OK. Then select Sign in beside opengen.',
      ],
      then: 'Approve access in your browser, then start a new session. Air comes with 2026.3 IDEs. On 2026.2, install it from the JetBrains Marketplace. Android Studio doesn’t have it. The older AI Assistant plugin can’t sign in to OpenGen.',
    },
    {
      id: 'devin-desktop',
      name: 'Devin Desktop (formerly Windsurf)',
      docs: 'https://docs.devin.ai/desktop/devin-local/customizations',
      place: 'app',
      copy: settings,
      steps: [
        'In the Agents window, open Customize, then MCPs, and choose This computer.',
        'Open the config file from that list. Add the opengen entry and keep your other servers.',
        'Refresh the list and select Authenticate.',
      ],
      then: 'Approve access in your browser.',
    },
    {
      id: 'instinct',
      name: 'Instinct',
      guide: 'instinct',
      place: 'app',
      copy: { label: 'Copy address', text: `${url}/readonly` },
      steps: [
        'Ask Instinct whether your workspace can add a remote server.',
        'If it can, give it this address. It needs no sign-in and only looks up models and prices.',
      ],
      then: 'Instinct doesn’t document this yet, so it may not work.',
    },
    {
      id: 'claude-code',
      name: 'Claude Code',
      guide: 'claude-code',
      place: 'terminal',
      copy: command('claude-code'),
      then: 'Approve access in your browser. If you already added OpenGen to Claude and use the same account, Claude Code has it too.',
    },
    {
      id: 'codex',
      name: 'Codex',
      guide: 'codex',
      place: 'terminal',
      copy: command('codex'),
      then: 'Codex opens the sign-in page itself. If it doesn’t, run codex mcp login opengen. The ChatGPT desktop app and the Codex IDE extension share this setup.',
    },
    {
      id: 'muse',
      name: 'Muse Code',
      guide: 'muse',
      place: 'terminal',
      copy: command('muse'),
      then: 'Approve access in your browser. Over SSH, add --headless to the second command.',
    },
    {
      id: 'hermes',
      name: 'Hermes Agent',
      guide: 'hermes',
      place: 'terminal',
      link: {
        label: 'Add to Hermes Desktop',
        href: `hermes://mcp/install?name=opengen&config=${encode(btoa(JSON.stringify({ url, auth: 'oauth' })))}`,
        adds: true,
      },
      copy: command('hermes'),
      then: 'In Hermes Desktop, confirm, then select Authorize. The command opens the sign-in page itself. Approve access in your browser, then start a new session.',
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      guide: 'opencode',
      place: 'terminal',
      copy: command('opencode'),
      then: 'Approve access in your browser. OpenCode 2 adds it to the current project. Add --global to the first command to use it everywhere.',
    },
    {
      id: 'openclaw',
      name: 'OpenClaw',
      guide: 'openclaw',
      place: 'terminal',
      copy: command('openclaw'),
      then: 'Approve access in your browser, then run openclaw mcp doctor opengen to check it.',
    },
    {
      id: 'pi',
      name: 'pi',
      guide: 'pi',
      place: 'terminal',
      copy: command('pi'),
      then: 'Approve access in your browser, then run /reload in any open session. Needs pi 0.99 or later.',
    },
    {
      id: 'grok-build',
      name: 'Grok Build CLI',
      guide: 'grok-bot',
      place: 'terminal',
      copy: command('grok'),
      then: 'Start grok. The sign-in page opens the first time it uses OpenGen.',
    },
    {
      id: 'antigravity',
      name: 'Google Antigravity',
      docs: 'https://antigravity.google/docs/mcp',
      place: 'terminal',
      copy: command('antigravity'),
      then: 'Start agy, type /mcp, select opengen and choose Authenticate. Approve access in your browser, copy the code it shows and paste it into the terminal. The Antigravity app and IDE share this setup.',
    },
    {
      id: 'gemini',
      name: 'Gemini CLI',
      docs: 'https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md',
      place: 'terminal',
      copy: command('gemini'),
      then: 'Start gemini and run /mcp auth opengen. Personal Google plans now use Antigravity instead.',
    },
    {
      id: 'cli',
      name: 'OpenGen CLI',
      guide: 'cli',
      place: 'terminal',
      copy: {
        label: 'Copy commands',
        text: [
          'npm install --prefix "$HOME/.opengen/cli" @opengen-dev/cli --ignore-scripts --no-audit --no-fund',
          'export PATH="$HOME/.opengen/cli/node_modules/.bin:$PATH"',
          `export OPENGEN_API_URL="${origin}"`,
          'opengen login',
        ].join('\n'),
      },
      then: 'For scripts, and for any assistant that can run commands but can’t add a server. Needs Node 22.12 or later.',
    },
  ];
}

export function otherAppAction(origin: string): ConnectAction {
  return {
    id: 'other',
    name: 'Any other app',
    place: 'app',
    copy: { label: 'Copy address', text: mcpAddress(origin) },
    steps: [
      'In the app’s settings, look for MCP servers, connectors or plugins.',
      'Add a remote server and paste the address. If it asks for a type, choose HTTP or Streamable HTTP.',
      'If it asks how to sign in, choose OAuth and leave the client ID empty.',
    ],
    then: 'Approve access in your browser.',
  };
}

/** A guide lists every step itself, so its button or command only points there. */
export function actionsForGuide(slug: string, origin: string): ConnectAction[] {
  return connectActions(origin)
    .filter((action) => action.guide === slug)
    .map((action) =>
      action.steps ? { ...action, steps: undefined, then: 'Then follow the steps below.' } : action,
    );
}

/** The same buttons and commands for an assistant reading the page as Markdown. */
export function renderConnectActionsMarkdown(actions: ConnectAction[], heading = '###'): string {
  return actions
    .map((action) => {
      const lines = [`${heading} ${action.name}`, ''];
      if (action.link) lines.push(`${action.link.label}: ${action.link.href}`, '');
      if (action.steps)
        lines.push(...action.steps.map((step, index) => `${index + 1}. ${step}`), '');
      if (action.copy) lines.push('```text', action.copy.text, '```', '');
      lines.push(action.then);
      return lines.join('\n');
    })
    .join('\n\n');
}
