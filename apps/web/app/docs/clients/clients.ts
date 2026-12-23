import { CONNECT_REVIEW_DATE, connectCommand, mcpAddress, mcpServersJson } from './connect-actions';

/** Primary documentation last reviewed. Documentation is not an interoperability test. */
export const AGENT_REVIEW_DATE = CONNECT_REVIEW_DATE;
/** Latest live client interoperability evidence recorded on /docs/clients. */
export const AGENT_EVIDENCE_DATE = '2026-11-30';
/** Goes under every table of tested clients. */
export const UNTESTED_APPS_NOTE = `Apps without a row here follow their maker’s instructions, read on ${AGENT_REVIEW_DATE}, and have not been tested.`;
export type AgentClient = {
  slug: string;
  name: string;
  monogram: string;
  kind: 'Hosted assistant' | 'Local agent' | 'CLI / API';
  reviewedAt?: string;
  publicDiscoveryOnly?: boolean;
  summary: string;
  approach: string;
  steps: string[];
  caution: string;
  source: { label: string; url: string };
  verification?: {
    cardLabel: string;
    badge: string;
    matrixEvidence: string;
    detailEvidence: string;
  };
  snippet?: (origin: string) => { label: string; code: string };
  secondarySnippet?: (origin: string) => { label: string; code: string };
};

export const agentClients: AgentClient[] = [
  {
    slug: 'chatgpt',
    name: 'ChatGPT',
    monogram: 'Cg',
    kind: 'Hosted assistant',
    summary:
      'Make images, video and audio from your ChatGPT chats. Add OpenGen as a custom plugin and sign in.',
    approach: 'Hosted MCP with OAuth',
    steps: [
      'On ChatGPT web, open Plugins (chatgpt.com/plugins), select the plus button, then Add custom MCP server. If the option is missing, your plan or workspace doesn’t allow it yet. On Business, only admins and owners can add one.',
      'Name it OpenGen, enter https://opengen.dev/mcp (or your self-hosted gateway’s /mcp URL) and select OAuth. Keep the registration method ChatGPT selects; dynamic client registration (DCR) works too.',
      'Accept the risk notice and select Create as a plugin. Install it from your plugins, complete OpenGen’s workspace consent, then type @OpenGen in a new conversation.',
    ],
    caution:
      'Hosted OAuth is live on https://opengen.dev; self-hosted gateways need public HTTPS and configured sign-in. ChatGPT web completed live OAuth DCR + PKCE consent, live refresh-token rotation (POST /oauth/token 200), 6/6 MCP tool discovery, read-only balance/catalog calls, a bounded live openai/gpt-image-2 text-to-image generation (1K, low quality; $0.00606 settled), and first-party /media capability PNG delivery (?utm_source=chatgpt.com resilient, plus MCP App preview card after Refresh tools) against https://opengen.dev/mcp on 2026-11-30; other models/operations and ChatGPT desktop/mobile remain separately unverified.',
    verification: {
      cardLabel: 'Live OAuth MCP + generation verified',
      badge: 'LIVE GENERATION VERIFIED',
      matrixEvidence:
        'ChatGPT web (2026-11-30): live OAuth DCR + PKCE consent, refresh-token rotation, 6/6 tools discovered, bounded openai/gpt-image-2 1K low-quality generation ($0.00606 settled), first-party /media PNG delivery (?utm_source=chatgpt.com), and MCP App preview card verified',
      detailEvidence:
        'ChatGPT web (2026-11-30): verified live OAuth DCR + PKCE consent, live refresh-token rotation (POST /oauth/token 200), 6/6 MCP tools discovered, read-only balance and catalog calls, bounded live openai/gpt-image-2 text-to-image (1K, low quality; $0.00606 settled), first-party /media PNG delivery (with ?utm_source=chatgpt.com), and MCP App preview card against https://opengen.dev/mcp. Other models/operations and ChatGPT desktop/mobile remain separately unverified.',
    },
    source: {
      label: 'Official OpenAI documentation',
      url: 'https://developers.openai.com/api/docs/guides/custom-mcp-server',
    },
  },
  {
    slug: 'claude',
    name: 'Claude',
    monogram: 'Cl',
    kind: 'Hosted assistant',
    summary:
      'Make images, video and audio from your Claude chats. Add OpenGen as a connector, with nothing to install.',
    approach: 'Remote connector with OAuth',
    steps: [
      'Select Add to Claude above, or open claude.ai/customize/connectors and add a custom connector with https://opengen.dev/mcp (or your self-hosted gateway’s /mcp URL). A free Claude plan holds one custom connector. On Team and Enterprise, an owner adds it first at claude.ai/admin-settings/connectors.',
      'Keep the sign-in options Claude marks Detected.',
      'Connect, review the OpenGen consent screen and enable the connector for your conversation.',
    ],
    caution:
      'Remote Claude connections originate from Anthropic’s servers. A gateway reachable only on your laptop or private network cannot serve this path. Claude web completed live OAuth DCR + PKCE consent, live refresh-token rotation (POST /oauth/token 200, balance succeeded >6h later without manual re-auth on 484d99f), 6/6 MCP tool discovery, read-only balance/catalog calls, a bounded live openai/gpt-image-2 text-to-image generation (1K, low quality; $0.0061 settled), and first-party /media capability PNG delivery + automatic MCP App CSP refresh against https://opengen.dev/mcp on 2026-11-30; other models/operations and Claude desktop/mobile remain separately unverified.',
    verification: {
      cardLabel: 'Live OAuth MCP + generation verified',
      badge: 'LIVE GENERATION VERIFIED',
      matrixEvidence:
        'Claude web (2026-11-30): live OAuth DCR + PKCE consent, refresh-token rotation (on 484d99f), 6/6 tools discovered, bounded openai/gpt-image-2 1K low-quality generation ($0.0061 settled), first-party /media PNG delivery, and MCP App preview card verified',
      detailEvidence:
        'Claude web (2026-11-30): verified live OAuth DCR + PKCE consent, live refresh-token rotation (POST /oauth/token 200, balance >6h later without re-auth on 484d99f), 6/6 MCP tools discovered, read-only balance and catalog calls, bounded live openai/gpt-image-2 text-to-image (1K, low quality; $0.0061 settled), first-party /media PNG delivery, and MCP App preview card against https://opengen.dev/mcp. Other models/operations and Claude desktop/mobile remain separately unverified.',
    },
    source: {
      label: 'Claude custom connector guide',
      url: 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp',
    },
  },
  {
    slug: 'claude-code',
    name: 'Claude Code',
    monogram: 'Cc',
    kind: 'Local agent',
    summary:
      'Make images, video and audio from Claude Code. Add the MCP server with one command, then sign in.',
    approach: 'Remote HTTP MCP or OpenGen CLI',
    steps: [
      'Review the commands above before running them. The first adds OpenGen to Claude Code for all your projects. Leave out --scope user to add it to the current project only.',
      'Complete browser sign-in and workspace consent when claude mcp login opengen opens the page. You can also open /mcp inside Claude Code. Without a local browser, add --no-browser.',
      'Check connection status with claude mcp get opengen and ask for catalog discovery before requesting a generation.',
    ],
    caution:
      'OpenGen accepts registered localhost callbacks with explicit ports, as documented by Claude Code. The complete callback URI must match registration. Claude Code 2.1.301 completed live OAuth DCR + S256 PKCE browser login and a Connected MCP status check (claude mcp get, clean POST /mcp handshake) against https://opengen.dev/mcp (484d99f) on 2026-11-30 (logout also verified 2026-11-28); local LLM turns were blocked by Claude Code’s own Anthropic auth (not OpenGen). LLM tool turn execution, token refresh, and billable generation remain pending.',
    verification: {
      cardLabel: 'Live OAuth login + MCP connected',
      badge: 'LIVE OAUTH CONNECTED',
      matrixEvidence:
        'Claude Code 2.1.301 (2026-11-30, 484d99f; logout 2026-11-28): live OAuth DCR + PKCE login and Connected MCP check (clean POST /mcp handshake) verified; LLM tool turn and generation pending',
      detailEvidence:
        'Claude Code 2.1.301 (2026-11-30, 484d99f; logout verified 2026-11-28): verified live OAuth DCR + S256 PKCE browser login and Connected MCP status check (claude mcp get, clean POST /mcp handshake) against https://opengen.dev/mcp. Local LLM turn was blocked by Claude Code’s own Anthropic auth (not OpenGen); LLM tool turn execution, token refresh, and billable generation remain pending.',
    },
    source: { label: 'Claude Code MCP documentation', url: 'https://code.claude.com/docs/en/mcp' },
    snippet: (origin) => ({
      label: 'Client configuration commands · review before running',
      code: connectCommand('claude-code', origin),
    }),
  },
  {
    slug: 'cursor',
    name: 'Cursor',
    monogram: 'Cu',
    kind: 'Local agent',
    summary:
      'Make images, video and audio from Cursor. Add OpenGen to your MCP settings, then sign in.',
    approach: 'Streamable HTTP MCP or OpenGen CLI',
    steps: [
      'Select Add to Cursor above and confirm. To do it by hand, open Cursor’s Customize page, or review a change to your chosen mcp.json.',
      'By hand, add the URL-only entry above and keep your other servers. Let Cursor initiate OAuth rather than adding a bearer header.',
      'Review the selected OpenGen workspace and permissions in your browser; then check that catalog tools are available.',
    ],
    caution:
      'OpenGen accepts Cursor’s documented HTTPS callback and explicit-port localhost callback when registered exactly. No Cursor version has been tested with OpenGen.',
    source: {
      label: 'Cursor MCP documentation',
      url: 'https://docs.grok.com/build/agents-window/mcp',
    },
    snippet: (origin) => ({
      label: 'Entry to merge into your existing settings',
      code: mcpServersJson('opengen', mcpAddress(origin)),
    }),
  },
  {
    slug: 'codex',
    name: 'Codex',
    monogram: 'Cx',
    kind: 'Local agent',
    summary:
      'Make images, video and audio from Codex. Add the MCP server with one command, then sign in.',
    approach: 'Native MCP OAuth or OpenGen CLI',
    steps: [
      'Review the command above. It changes the MCP configuration shared by the Codex CLI, the IDE extension and the ChatGPT desktop app.',
      'Codex opens OpenGen’s sign-in page itself. Review the consent in your browser. If the page doesn’t open, run codex mcp login opengen.',
      'Inspect MCP status and ask for catalog discovery. A saved server definition alone does not establish a successful connection.',
    ],
    caution:
      'codex-cli 0.155.1 completed live OAuth refresh-token rotation (POST /oauth/token 200 on its 2026-11-27 grant), fresh OAuth DCR + PKCE login, 6/6 MCP tool discovery, read-only balance/catalog_get/pricing.list calls, a bounded live openai/gpt-image-2 text-to-image generation (1K, low quality; $0.00598 settled), and first-party /media PNG delivery (?utm_source=test resilient) against https://opengen.dev/mcp (484d99f) on 2026-11-30. Other models/operations, upload/edit flows, and other Codex versions remain separately unverified.',
    verification: {
      cardLabel: 'Live OAuth MCP + generation verified',
      badge: 'LIVE GENERATION VERIFIED',
      matrixEvidence:
        'codex-cli 0.155.1 (2026-11-30, 484d99f): live OAuth refresh-token rotation, fresh DCR + PKCE login, 6/6 tools discovered, balance/catalog_get/pricing.list, bounded openai/gpt-image-2 1K low-quality generation ($0.00598 settled), and first-party /media PNG delivery (?utm_source=test) verified',
      detailEvidence:
        'codex-cli 0.155.1 (2026-11-30, 484d99f): verified live OAuth refresh-token rotation (POST /oauth/token 200 on 2026-11-27 grant), fresh OAuth DCR + PKCE login, 6/6 MCP tools discovered, read-only balance/catalog_get/pricing.list, bounded live openai/gpt-image-2 text-to-image (1K, low quality; $0.00598 settled), and first-party /media PNG delivery (with ?utm_source=test) against https://opengen.dev/mcp. Other models/operations, upload/edit flows, and other Codex versions remain separately unverified.',
    },
    source: {
      label: 'Official OpenAI command reference',
      url: 'https://learn.chatgpt.com/docs/developer-commands',
    },
    snippet: (origin) => ({
      label: 'Client configuration command · review before running',
      code: connectCommand('codex', origin),
    }),
  },
  {
    slug: 'muse',
    name: 'Muse',
    monogram: 'Mu',
    kind: 'Local agent',
    summary:
      'Make images, video and audio from Muse Code. Add the MCP server in your terminal, then sign in.',
    approach: 'Streamable HTTP MCP (OAuth DCR)',
    steps: [
      'In a terminal, run the add and login commands above (or merge the mcpServers entry with "schema_version": 1 into ~/.config/muse/settings.json). Use --headless on remote or SSH sessions.',
      'Complete OpenGen browser sign-in and workspace consent, then run muse mcp list or /mcp inside Muse Code to confirm tools load.',
      'Hosted Meta Muse web (muse.ai) currently lists only curated prebuilt apps in Settings → Connectors (no custom MCP URL option as of 2026-11-29); use Muse Code CLI or a scoped workspace API key from /app/keys instead.',
    ],
    caution:
      'Muse Code settings.json requires top-level "schema_version": 1 alongside mcpServers. Muse Code 1.4.25 completed live OAuth DCR + RFC 8252 ephemeral-port browser login (muse mcp login), workspace consent, and token exchange (transport=streamable-http, auth=logged-in, enabled=true) against https://opengen.dev/mcp (484d99f) on 2026-11-30 (local logout also verified 2026-11-29; note muse mcp logout clears local credentials without revoking the server grant — revoke in /app/apps when disconnecting). Hosted Meta Muse web (muse.ai, inspected 2026-11-29) lists only curated prebuilt connectors with no custom MCP connector UI. Local LLM turns were blocked by Muse’s own Meta auth (muse login required, not OpenGen); MCP tool invocation in Muse Code, token refresh, and billable generation remain pending.',
    verification: {
      cardLabel: 'Live OAuth login verified',
      badge: 'LIVE OAUTH LOGIN VERIFIED',
      matrixEvidence:
        'Muse Code 1.4.25 (2026-11-30, 484d99f; local logout and muse.ai inspection 2026-11-29): live OAuth DCR + RFC 8252 ephemeral-port browser login, consent, and token exchange (auth=logged-in) verified; hosted muse.ai has no custom MCP UI',
      detailEvidence:
        'Muse Code 1.4.25 (2026-11-30, 484d99f; local logout and muse.ai inspection 2026-11-29): verified live OAuth DCR + RFC 8252 ephemeral-port browser login, workspace consent, and token exchange (transport=streamable-http, auth=logged-in, enabled=true) against https://opengen.dev/mcp. Hosted Meta Muse web (muse.ai, inspected 2026-11-29) lists only curated prebuilt connectors with no custom MCP UI. Local LLM turns were blocked by Muse’s own Meta auth (not OpenGen); MCP tool invocation, token refresh, and billable generation remain pending.',
    },
    source: {
      label: 'Meta AI developer documentation',
      url: 'https://dev.meta.ai/docs/muse-code/extending',
    },
    snippet: (origin) => ({
      label: 'Muse Code CLI commands · review before running',
      code: connectCommand('muse', origin),
    }),
    secondarySnippet: (origin) => ({
      label: 'Equivalent ~/.config/muse/settings.json entry',
      code: JSON.stringify(
        {
          schema_version: 1,
          mcpServers: {
            opengen: {
              type: 'streamable-http',
              url: `${origin}/mcp`,
            },
          },
        },
        null,
        2,
      ),
    }),
  },
  {
    slug: 'openclaw',
    name: 'OpenClaw',
    monogram: 'Oc',
    kind: 'Local agent',
    summary:
      'Make images, video and audio from OpenClaw. Add the MCP server in your terminal, then sign in.',
    approach: 'Streamable HTTP MCP or OpenGen CLI',
    steps: [
      'Run the commands above. Or in OpenClaw’s Control UI, open Settings → MCP and add a Streamable HTTP server with https://opengen.dev/mcp (or your self-hosted OpenGen gateway’s /mcp URL).',
      'In the Control UI, set auth: "oauth" for the server in the scoped editor, then select Sign in. Signing in there needs an administrator.',
      'After browser consent, run openclaw mcp doctor opengen to check the saved setup before using its tools.',
    ],
    caution:
      'OAuth, callback reachability and credential ownership depend on the OpenClaw gateway and version. Instructions are documentation-based; an OpenGen connection has not been tested.',
    source: { label: 'OpenClaw MCP documentation', url: 'https://docs.openclaw.ai/tools/mcp' },
    snippet: (origin) => ({
      label: 'Client configuration commands · review before running',
      code: connectCommand('openclaw', origin),
    }),
  },
  {
    slug: 'hermes',
    name: 'Hermes Agent',
    monogram: 'He',
    kind: 'Local agent',
    summary:
      'Make images, video and audio from Hermes Agent. Add the MCP server with its CLI, then sign in.',
    approach: 'HTTP MCP with OAuth or OpenGen CLI',
    steps: [
      'Run the Hermes CLI command above, or select Add to Hermes Desktop above, confirm in the app and select Authorize. You can also merge the mcp_servers entry into Hermes config.yaml without replacing other configuration.',
      'Complete OpenGen’s browser sign-in and workspace consent when prompted, or run hermes mcp login opengen from a fresh terminal.',
      'Check connection and tool discovery with hermes mcp test opengen before allowing generation. Remote or headless sessions may need a different callback arrangement.',
    ],
    caution:
      'Hermes Agent v0.16.0 completed live OAuth 2.1 PKCE browser login, live tool discovery via hermes mcp test opengen (Connected, 6/6 tools discovered), and hermes chat tool registration (6 OpenGen tools + 2 MCP resource utilities) against https://opengen.dev/mcp (484d99f) on 2026-11-30; local LLM turns were blocked by unconfigured Hermes inference provider keys (not OpenGen). LLM tool invocation, token refresh, and billable generation remain pending.',
    verification: {
      cardLabel: 'Live OAuth + 6/6 tools discovered',
      badge: 'LIVE OAUTH + TOOLS VERIFIED',
      matrixEvidence:
        'Hermes Agent v0.16.0 (2026-11-30, 484d99f): live OAuth 2.1 PKCE login, hermes mcp test opengen (Connected, 6/6 tools discovered), and hermes chat tool registration verified; LLM tool invocation and generation pending',
      detailEvidence:
        'Hermes Agent v0.16.0 (2026-11-30, 484d99f): verified live OAuth 2.1 PKCE browser login, hermes mcp test opengen (Connected, 6/6 tools discovered), and hermes chat registration of 6 OpenGen tools + 2 MCP resource utilities against https://opengen.dev/mcp. Local LLM turns were blocked by unconfigured Hermes inference provider keys (not OpenGen); LLM tool invocation, token refresh, and billable generation remain pending.',
    },
    source: {
      label: 'Hermes MCP documentation',
      url: 'https://hermesagent.com/docs/user-guide/features/mcp',
    },
    snippet: (origin) => ({
      label: 'Client configuration command · review before running',
      code: connectCommand('hermes', origin),
    }),
    secondarySnippet: (origin) => ({
      label: 'Equivalent config.yaml entry to merge into your settings',
      code: `mcp_servers:\n  opengen:\n    url: "${origin}/mcp"\n    auth: oauth`,
    }),
  },
  {
    slug: 'opencode',
    name: 'OpenCode',
    monogram: 'Op',
    kind: 'Local agent',
    summary:
      'Make images, video and audio from OpenCode. Add the MCP server in your terminal, then sign in.',
    approach: 'Remote MCP OAuth or OpenGen CLI',
    steps: [
      'Run the commands above. OpenCode 2 adds OpenGen to the current project; add --global to the first command to use it everywhere. To edit settings instead, merge the remote entry below into opencode.json.',
      'Complete browser sign-in when opencode mcp auth opengen opens the page.',
      'Use opencode mcp list to inspect auth status and test discovery before any paid request.',
    ],
    caution:
      'OpenCode documents automatic OAuth and dynamic registration. No OpenCode version, callback, refresh or OpenGen tool call has been verified end to end.',
    source: { label: 'OpenCode MCP documentation', url: 'https://opencode.ai/docs/mcp-servers/' },
    snippet: (origin) => ({
      label: 'Client configuration commands · review before running',
      code: connectCommand('opencode', origin),
    }),
    secondarySnippet: (origin) => ({
      label: 'Equivalent opencode.json entry for OpenCode 2 to merge into your settings',
      code: JSON.stringify(
        { mcp: { servers: { opengen: { type: 'remote', url: mcpAddress(origin) } } } },
        null,
        2,
      ),
    }),
  },
  {
    slug: 'pi',
    name: 'pi',
    monogram: 'pi',
    kind: 'Local agent',
    summary:
      'Make images, video and audio from pi. Add the MCP server with pi’s own command, then sign in.',
    approach: 'Native MCP OAuth or OpenGen CLI',
    steps: [
      'Run the commands above with pi 0.99 or later. The first saves OpenGen for all your projects; add --local to save it in the current project only.',
      'Complete browser sign-in when pi mcp login opengen opens the page. Over SSH, paste the redirected address back into the terminal.',
      'Run pi mcp list to check the connection, then /reload in any session that was already open. On an older pi, use the OpenGen CLI instead.',
    ],
    caution:
      'pi has had built-in MCP support with OAuth since 0.99.0 (2026-09-29). An installed extension that registers /mcp replaces it in sessions. No pi version has been tested with OpenGen.',
    source: {
      label: 'pi MCP documentation',
      url: 'https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/mcp.md',
    },
    snippet: (origin) => ({
      label: 'Client configuration commands · review before running',
      code: connectCommand('pi', origin),
    }),
  },
  {
    slug: 'instinct',
    publicDiscoveryOnly: true,
    name: 'Instinct',
    monogram: 'In',
    kind: 'Hosted assistant',
    summary:
      'Check whether your Instinct workspace can use a remote MCP server, starting with public model discovery.',
    approach: 'Read-only MCP compatibility check',
    steps: [
      'Ask Instinct whether it supports a custom remote MCP server in your workspace. If it does, use the read-only URL above.',
      'Ask it to call find_models and list two video models. This check needs no account credentials and creates no generation.',
      'If the connector is unavailable, open OpenGen Playground to create media. For an authenticated MCP connection, choose a client with verified OAuth support from the client directory.',
    ],
    caution:
      'OpenGen has not verified an end-to-end connection with Instinct. Never paste API keys, session cookies or sign-in codes into chat.',
    source: { label: 'Instinct product overview', url: 'https://instinct.com/' },
    snippet: (origin) => ({
      label: 'Public read-only MCP endpoint',
      code: origin + '/mcp/readonly',
    }),
  },
  {
    slug: 'grok-bot',
    name: 'Grok Bot',
    monogram: 'Gb',
    kind: 'Hosted assistant',
    summary:
      'Make images, video and audio from Grok Bot. Add OpenGen as a custom connector, then sign in.',
    approach: 'Custom Remote HTTPS MCP (OAuth DCR)',
    steps: [
      'In the Grok Bot desktop app, open Connect apps, scroll to the bottom and select Add a custom connector.',
      'Enter OpenGen as the Name, choose Remote HTTPS as the Type and enter https://opengen.dev/mcp (or your self-hosted gateway’s /mcp URL) as the Server URL. Leave the HTTP headers and Client ID empty to use OAuth dynamic client registration, then select Add plugin. On the web version we tested on 2026-11-30, select Add MCP Server instead, leave Headers blank and select Add MCP.',
      'If the app shows Needs auth, select Authenticate. Complete OpenGen browser sign-in and workspace consent, verify OpenGen appears Connected with the expected MCP tools, and use get_model and estimate_cost before approving a bounded generation. Check balance only if the price is above $0.',
    ],
    caution:
      'No OpenGen marketplace plugin is published for Grok Bot. Grok Bot web completed live OAuth DCR + PKCE workspace consent, live refresh-token rotation (POST /oauth/token 200, balance succeeded >6h later without manual re-auth on 484d99f), 6/6 MCP tool discovery, balance and catalog_get, a live bounded openai/gpt-image-2 text-to-image generation (1K, low quality; $0.006 settled from a $0.03 hold), and clickable first-party /media PNG fallback link delivery against https://opengen.dev/mcp on 2026-11-30. Other models and operations, the Grok desktop app, and Grok CLI remain separately unverified.',
    verification: {
      cardLabel: 'Live OAuth MCP + generation verified',
      badge: 'LIVE GENERATION VERIFIED',
      matrixEvidence:
        'Grok Bot web (2026-11-30): live OAuth DCR + MCP connection, refresh-token rotation (on 484d99f), 6/6 tools discovered, balance/catalog_get, bounded openai/gpt-image-2 1K low-quality generation ($0.006 settled), and clickable first-party /media PNG delivery verified',
      detailEvidence:
        'Grok Bot web (2026-11-30): verified live OAuth DCR + PKCE workspace consent, live refresh-token rotation (POST /oauth/token 200, balance >6h later without re-auth on 484d99f), 6/6 MCP tools discovered, balance and catalog_get, live bounded openai/gpt-image-2 text-to-image (1K, low quality; $0.006 settled from $0.03 hold), and clickable first-party /media PNG fallback link delivery against https://opengen.dev/mcp. Other models/operations, Grok desktop, and Grok CLI remain separately unverified.',
    },
    source: {
      label: 'Grok Bot app documentation',
      url: 'https://docs.grok.com/grok-bot/computer-and-apps',
    },
    snippet: (origin) => ({
      label: 'Grok Build CLI command · review before running',
      code: connectCommand('grok', origin),
    }),
    secondarySnippet: (origin) => ({
      label: 'Equivalent ~/.grok/config.toml entry',
      code: `[mcp_servers.opengen]\nurl = "${origin}/mcp"`,
    }),
  },
  {
    slug: 'cli',
    name: 'CLI & API',
    monogram: '>_',
    kind: 'CLI / API',
    reviewedAt: '2026-11-30',
    summary:
      'Make images, video and audio from your terminal or code. Sign in with the CLI, or create an API key.',
    approach: 'OpenGen browser PKCE login / scoped API key',
    steps: [
      'Install @opengen-dev/cli into an isolated prefix on Node 22.12 or later (npm install --prefix "$HOME/.opengen/cli" @opengen-dev/cli --ignore-scripts --no-audit --no-fund), or install from the checksum-verified offline release bundle, then add "$HOME/.opengen/cli/node_modules/.bin" to your PATH.',
      'Set OPENGEN_API_URL if targeting a self-hosted gateway (defaults to https://opengen.dev; MEDIA_ROUTER_URL remains a supported alias), then run login and doctor below. Review the paying workspace and read/generate permissions in your browser.',
      'For a backend API integration, create a separate expiring read/generate key in Workspace → API keys (/app/keys). Save it once as OPENGEN_API_KEY in your secret manager and send it only in the Authorization header.',
    ],
    caution:
      'Published @opengen-dev/cli 0.1.5 (2026-12-23) completed clean isolated npm install and live unauthenticated pricing/collections/catalog get and a Kling Image 4.0 estimate against https://opengen.dev. Published @opengen-dev/cli 0.1.2 (2026-11-28) completed clean isolated npm install, live browser opengen login (read/generate), authenticated doctor/balance/catalog search, and opengen logout with server revocation against https://opengen.dev. Source apps/cli 0.1.2 at 484d99f (2026-11-30) verified unauthenticated pricing (178 routes)/catalog/deployments/operations, live browser PKCE login, authenticated status/balance/models.schema, a bounded live openai/gpt-image-2 text-to-image generation (1K, low quality; $0.005985 settled) via generate → job wait → job get → job recover --idempotency-key, and first-party /media PNG delivery (?utm_source=test resilient). Authenticated login, long-lived CLI token refresh, upload/edit flows, and image generation on published @opengen-dev/cli 0.1.5 remain separately unverified. Do not pass tokens in command arguments, URLs or checked-in files.',
    verification: {
      cardLabel: 'Live browser login + generation verified',
      badge: 'LIVE GENERATION VERIFIED',
      matrixEvidence:
        'Source apps/cli 0.1.2 at 484d99f (2026-11-30): unauthenticated pricing (178 routes)/catalog, live browser login, bounded openai/gpt-image-2 1K low-quality generate/wait/get/recover ($0.005985 settled), and first-party /media PNG delivery (?utm_source=test) verified; published @opengen-dev/cli 0.1.2 (2026-11-28) clean npm install, login, read-only doctor/balance/catalog search, and logout revocation verified',
      detailEvidence:
        'Published @opengen-dev/cli 0.1.5 (2026-12-23): verified clean isolated npm install and live unauthenticated pricing/collections/catalog get and a Kling Image 4.0 estimate against https://opengen.dev; source apps/cli 0.1.2 at 484d99f (2026-11-30): verified unauthenticated pricing (178 routes)/catalog/deployments/operations, live browser PKCE login, authenticated status/balance/models.schema, bounded live openai/gpt-image-2 text-to-image (1K, low quality; $0.005985 settled) via generate → job wait → job get → job recover --idempotency-key, and first-party /media PNG delivery (with ?utm_source=test) against https://opengen.dev; published @opengen-dev/cli 0.1.2 (2026-11-28) verified clean npm install, login, read-only doctor/balance/catalog search, and logout revocation. Authenticated login, long-lived CLI token refresh, upload/edit flows, and image generation on published @opengen-dev/cli 0.1.5 remain separately unverified.',
    },
    source: { label: 'OpenGen MCP & CLI guide', url: '/docs/mcp' },
    snippet: (origin) => ({
      label: 'Sign in, diagnose your workspace, and search the catalog',
      code: `export OPENGEN_API_URL="${origin}"\nopengen login\nopengen doctor\nopengen catalog search "gpt-image-2"`,
    }),
    secondarySnippet: () => ({
      label: 'Submit once with a persisted idempotency key',
      code: `cat <<'EOF' > request.json\n{\n  "modelId": "openai/gpt-image-2",\n  "operation": "text-to-image",\n  "input": {\n    "prompt": "A matte ceramic teapot on dark slate, studio lighting",\n    "resolution": "1K",\n    "quality": "low"\n  },\n  "billing": "managed",\n  "maxCostMicros": 50000\n}\nEOF\n\nopengen pricing estimate --input request.json\n\n# After confirming the route and price, and your balance if the price is above $0 (save OPENGEN_IDEMPOTENCY_KEY once and reuse it on retry):\nopengen generate --input request.json --idempotency-key "\${OPENGEN_IDEMPOTENCY_KEY:?Set and save a unique ID before submitting}"`,
    }),
  },
];

export function findAgentClient(slug: string): AgentClient | undefined {
  return agentClients.find((client) => client.slug === slug);
}

/**
 * Formats an intent-rich SEO `<title>` for `/docs/clients/[client]` pages (38–58 chars).
 * Keeps native MCP vs CLI-first (`cli`) setup paths accurate without duplicating `OpenGen`.
 */
export function buildClientSetupTitle(client: Pick<AgentClient, 'slug' | 'name'>): string {
  if (client.slug === 'cli') {
    return 'CLI & REST API Setup — Image, Video & Audio | OpenGen';
  }
  const full = `${client.name} MCP Setup — Image, Video & Audio | OpenGen`;
  if (full.length <= 60) return full;
  return `${client.name} MCP & CLI Setup | OpenGen`;
}

/**
 * Returns the universal copy-paste setup prompt shown at the top of Agents & AI Tools.
 */
export function universalAgentSetupPrompt(origin: string): string {
  return `Set up OpenGen using ${origin}/llms.txt (MCP server: ${origin}/mcp). Connect my workspace with OAuth, then show me a model I can run and its price from estimate_cost. Check my balance only if that price is above $0. Ask before you generate.`;
}

/**
 * Returns a tailored, copy-pasteable setup prompt for a specific agent client.
 */
export function agentSetupPrompt(client: AgentClient, origin: string): string {
  const guideUrl = `${origin}/docs/clients/${client.slug}`;
  const mcpUrl = `${origin}/mcp`;
  const cliLogin =
    origin === 'https://opengen.dev'
      ? 'opengen login'
      : `OPENGEN_API_URL='${origin.replace(/'/g, "'\\''")}' opengen login`;

  if (client.publicDiscoveryOnly) {
    return `Read ${guideUrl}.md. If your client supports remote MCP, connect to ${mcpUrl}/readonly without credentials. Call find_models and list two video models. Do not sign in or start a generation.`;
  }
  switch (client.slug) {
    case 'chatgpt':
      return `Help me connect OpenGen to ChatGPT using ${guideUrl}. Walk me through adding ${mcpUrl} as a custom OAuth MCP plugin, then confirm which workspace is connected.`;
    case 'claude':
      return `Help me connect OpenGen to Claude using ${guideUrl}. Walk me through adding ${mcpUrl} as a custom remote OAuth connector, then confirm which workspace is connected.`;
    case 'claude-code':
      return `Set up OpenGen in Claude Code following ${guideUrl}: add the HTTP MCP server at ${mcpUrl}, guide me through OAuth login, and confirm which workspace is connected.`;
    case 'cursor':
      return `Set up OpenGen in Cursor following ${guideUrl}: add ${mcpUrl} to my MCP config without overwriting other servers, guide me through OAuth sign-in, and confirm which workspace is connected.`;
    case 'codex':
      return `Set up OpenGen in Codex following ${guideUrl}: register the Streamable HTTP MCP server at ${mcpUrl} with OAuth DCR, guide me through login, and confirm which workspace is connected.`;
    case 'muse':
      return `Set up OpenGen in Muse Code following ${guideUrl}: add ${mcpUrl} as a streamable-http MCP server, run OAuth login, and verify the OpenGen tools load.`;
    case 'openclaw':
      return `Set up OpenGen in OpenClaw following ${guideUrl}: add ${mcpUrl} as a Streamable HTTP MCP server with OAuth, guide me through sign-in, and check MCP diagnostics.`;
    case 'hermes':
      return `Set up OpenGen in Hermes Agent following ${guideUrl}: register ${mcpUrl} with OAuth, guide me through browser consent, and run hermes mcp test opengen.`;
    case 'opencode':
      return `Set up OpenGen in OpenCode following ${guideUrl}: add the remote MCP server at ${mcpUrl}, guide me through OAuth login, and verify opencode mcp list.`;
    case 'pi':
      return `Set up OpenGen in pi following ${guideUrl}: add the MCP server at ${mcpUrl}, guide me through browser sign-in, and check pi mcp list.`;
    case 'grok-bot':
      return `Help me connect OpenGen to Grok Bot using ${guideUrl}. Walk me through adding ${mcpUrl} as a custom Remote HTTPS MCP connector with OAuth, then confirm which workspace is connected.`;
    case 'cli':
      return `Set up the OpenGen CLI following ${guideUrl}: install @opengen-dev/cli, guide me through ${cliLogin}, and run opengen doctor.`;
    default:
      return `Set up OpenGen in ${client.name} using ${guideUrl} (MCP server: ${mcpUrl}), complete OAuth login, and confirm which workspace is connected.`;
  }
}
