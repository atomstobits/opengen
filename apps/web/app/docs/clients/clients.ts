/** Primary documentation reviewed 2026-11-03. Documentation is not an interoperability test. */
export const AGENT_REVIEW_DATE = '2026-11-03';
/** Latest live client interoperability evidence recorded on /docs/clients. */
export const AGENT_EVIDENCE_DATE = '2026-11-30';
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
    reviewedAt: '2026-11-30',
    summary: 'Add a custom MCP plugin and authorize a paying workspace in your browser.',
    approach: 'Hosted MCP with OAuth',
    steps: [
      'On ChatGPT web, open Plugins (chatgpt.com/plugins), select Add → Add custom MCP server. Workspace permissions can restrict this option.',
      'Name it OpenGen, enter https://opengen.dev/mcp (or your self-hosted gateway’s /mcp URL) and select OAuth. Use dynamic client registration (DCR); OpenGen does not advertise Client ID Metadata Documents.',
      'Select Create as a plugin, choose Continue connecting app to complete OpenGen’s workspace consent, and invoke the installed plugin in a new conversation.',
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
    reviewedAt: '2026-11-30',
    summary: 'Use a remote connector, with no local installer or provider credentials.',
    approach: 'Remote connector with OAuth',
    steps: [
      'Open Customize → Connectors (or Plugins at claude.ai/plugins/yours) and add a custom connector with https://opengen.dev/mcp (or your self-hosted gateway’s /mcp URL). Team and Enterprise setup may require an owner.',
      'Choose sign-in authentication and Register automatically for the OAuth client. OpenGen supports dynamic registration, not Claude’s published CIMD identity.',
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
    reviewedAt: '2026-11-30',
    summary: 'Register an HTTP MCP server, then use the client’s browser authorization.',
    approach: 'Remote HTTP MCP or OpenGen CLI',
    steps: [
      'Review the HTTP registration command below before running it. It changes Claude Code’s MCP configuration.',
      'Run claude mcp login opengen (or open /mcp inside Claude Code), choose OpenGen and complete browser sign-in and workspace consent.',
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
      label: 'Client configuration command · review before running',
      code: `claude mcp add --transport http opengen ${origin}/mcp`,
    }),
  },
  {
    slug: 'cursor',
    name: 'Cursor',
    monogram: 'Cu',
    kind: 'Local agent',
    summary: 'Preview a URL-only MCP configuration and authorize through Cursor.',
    approach: 'Streamable HTTP MCP or OpenGen CLI',
    steps: [
      'Open Cursor’s Customize page to manage MCP servers, or review a change to your chosen mcp.json.',
      'Add the URL-only entry below while preserving your other servers. Let Cursor initiate OAuth rather than adding a bearer header.',
      'Review the selected OpenGen workspace and permissions in your browser; then check that catalog tools are available.',
    ],
    caution:
      'OpenGen accepts Cursor’s documented HTTPS callback and explicit-port localhost callback when registered exactly. No Cursor version has been tested with OpenGen.',
    source: { label: 'Cursor MCP documentation', url: 'https://cursor.com/docs/mcp' },
    snippet: (origin) => ({
      label: 'Entry to merge into your existing settings',
      code: JSON.stringify({ mcpServers: { opengen: { url: `${origin}/mcp` } } }, null, 2),
    }),
  },
  {
    slug: 'codex',
    name: 'Codex',
    monogram: 'Cx',
    kind: 'Local agent',
    reviewedAt: '2026-11-30',
    summary: 'Add a Streamable HTTP server and use OAuth login with read/generate scopes.',
    approach: 'Native MCP OAuth or OpenGen CLI',
    steps: [
      'Review the commands below. Adding a server changes the MCP configuration shared by the Codex CLI and IDE.',
      'Run the login command in an interactive terminal and review OpenGen’s consent in your browser.',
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
      label: 'Client configuration commands · review before running',
      code: `codex mcp add opengen --url ${origin}/mcp\ncodex mcp login opengen --scopes read,generate --oauth-client-registration dcr`,
    }),
  },
  {
    slug: 'muse',
    name: 'Muse',
    monogram: 'Mu',
    kind: 'Local agent',
    reviewedAt: '2026-11-30',
    summary: 'Add a Streamable HTTP MCP server in Muse Code with native OAuth.',
    approach: 'Streamable HTTP MCP (OAuth DCR)',
    steps: [
      'In Muse Code, run the add and login commands below (or merge the mcpServers entry with "schema_version": 1 into ~/.config/muse/settings.json). Use --headless on remote or SSH sessions.',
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
    source: { label: 'Meta AI developer documentation', url: 'https://dev.meta.ai/docs' },
    snippet: (origin) => ({
      label: 'Muse Code CLI commands · review before running',
      code: `muse mcp add opengen --url ${origin}/mcp --user\nmuse mcp login opengen`,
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
      'Use the client’s MCP settings and browser authorization; verify the connection separately.',
    approach: 'Streamable HTTP MCP or OpenGen CLI',
    steps: [
      'In OpenClaw’s Control UI, open Settings → MCP and add a Streamable HTTP server with your gateway’s /mcp URL.',
      'Configure OAuth (auth: oauth) through the scoped editor, then use Sign in for an enabled HTTP server.',
      'After browser consent, check the server with OpenClaw’s MCP diagnostics before using its tools.',
    ],
    caution:
      'OAuth, callback reachability and credential ownership depend on the OpenClaw gateway and version. Instructions are documentation-based; an OpenGen connection has not been tested.',
    source: { label: 'OpenClaw MCP documentation', url: 'https://docs.openclaw.ai/tools/mcp' },
  },
  {
    slug: 'hermes',
    name: 'Hermes Agent',
    monogram: 'He',
    kind: 'Local agent',
    reviewedAt: '2026-11-30',
    summary: 'Register the remote OAuth MCP server with the Hermes CLI or config.yaml.',
    approach: 'HTTP MCP with OAuth or OpenGen CLI',
    steps: [
      'Run the Hermes CLI command below (or merge the mcp_servers entry into Hermes config.yaml without replacing other configuration).',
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
      url: 'https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp',
    },
    snippet: (origin) => ({
      label: 'Client configuration command · review before running',
      code: `hermes mcp add opengen --url ${origin}/mcp --auth oauth`,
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
    summary: 'Configure a remote MCP server and complete the client’s OAuth flow.',
    approach: 'Remote MCP OAuth or OpenGen CLI',
    steps: [
      'Review a change to opencode.json. Merge the remote entry below into your existing mcp object.',
      'Run opencode mcp auth opengen to open authorization in your browser.',
      'Use opencode mcp list to inspect auth status and test discovery before any paid request.',
    ],
    caution:
      'OpenCode documents automatic OAuth and dynamic registration. No OpenCode version, callback, refresh or OpenGen tool call has been verified end to end.',
    source: { label: 'OpenCode MCP documentation', url: 'https://opencode.ai/docs/mcp-servers/' },
    snippet: (origin) => ({
      label: 'Entry to merge into your existing settings',
      code: JSON.stringify({ mcp: { opengen: { type: 'remote', url: `${origin}/mcp` } } }, null, 2),
    }),
  },
  {
    slug: 'pi',
    name: 'pi',
    monogram: 'pi',
    kind: 'Local agent',
    summary: 'Use the portable OpenGen CLI; native MCP is not assumed.',
    approach: 'CLI through the agent’s shell',
    steps: [
      'Install @opengen-dev/cli into an isolated prefix on Node 22.12+ (npm install --prefix "$HOME/.opengen/cli" @opengen-dev/cli --ignore-scripts --no-audit --no-fund) or use the reviewed offline release bundle; no source checkout is needed.',
      'Complete opengen login in an interactive terminal (defaults to https://opengen.dev, or set OPENGEN_API_URL for a self-hosted gateway), then run opengen doctor.',
      'Ask pi to use the documented CLI for catalog discovery. Keep credentials in the private profile, outside the project.',
    ],
    caution:
      'The pi project documents MCP through extensions rather than core support. No extension has been selected or verified; the shell/CLI workflow is also unverified in pi.',
    source: {
      label: 'pi project documentation',
      url: 'https://github.com/earendil-works/pi/tree/main/packages/coding-agent',
    },
  },
  {
    slug: 'instinct',
    publicDiscoveryOnly: true,
    name: 'Instinct',
    monogram: 'In',
    kind: 'Hosted assistant',
    reviewedAt: '2026-12-19',
    summary:
      'Check whether your Instinct workspace can use a remote MCP server, starting with public model discovery.',
    approach: 'Read-only MCP compatibility check',
    steps: [
      'Ask Instinct whether it supports a custom remote MCP server in your workspace. If it does, use the read-only URL below.',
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
    reviewedAt: '2026-11-30',
    summary: 'Add OpenGen as a custom Remote HTTPS MCP connector in Grok Bot or Grok CLI.',
    approach: 'Custom Remote HTTPS MCP (OAuth DCR)',
    steps: [
      'In Grok Bot, open Connect apps (bottom-left), scroll to the bottom, and select Add a custom connector → Add MCP Server.',
      'Enter OpenGen as the Name and https://opengen.dev/mcp (or your self-hosted gateway’s /mcp URL) as the Server URL. Leave Headers blank on web (or choose Remote HTTPS with blank Client ID / Client secret on desktop) to use OAuth dynamic client registration, then select Add MCP.',
      'Complete OpenGen browser sign-in and workspace consent, verify OpenGen appears Connected with the expected MCP tools, and check balance and get_model before approving a bounded generation.',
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
      url: 'https://docs.x.ai/grok-bot/computer-and-apps',
    },
    snippet: (origin) => ({
      label: 'Grok CLI registration command · review before running',
      code: `grok mcp add --transport http opengen ${origin}/mcp`,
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
    summary: 'Use the portable CLI with browser login, or create one scoped workspace API key.',
    approach: 'OpenGen browser PKCE login / scoped API key',
    steps: [
      'Install @opengen-dev/cli into an isolated prefix on Node 22.12 or later (npm install --prefix "$HOME/.opengen/cli" @opengen-dev/cli --ignore-scripts --no-audit --no-fund), or install from the checksum-verified offline release bundle, then add "$HOME/.opengen/cli/node_modules/.bin" to your PATH.',
      'Set OPENGEN_API_URL if targeting a self-hosted gateway (defaults to https://opengen.dev; MEDIA_ROUTER_URL remains a supported alias), then run login and doctor below. Review the paying workspace and read/generate permissions in your browser.',
      'For a backend API integration, create a separate expiring read/generate key in Workspace → API keys (/app/keys). Save it once as OPENGEN_API_KEY in your secret manager and send it only in the Authorization header.',
    ],
    caution:
      'Published @opengen-dev/cli 0.1.4 (2026-12-02) completed clean isolated npm install and live unauthenticated pricing/collections/catalog get against https://opengen.dev. Published @opengen-dev/cli 0.1.2 (2026-11-28) completed clean isolated npm install, live browser opengen login (read/generate), authenticated doctor/balance/catalog search, and opengen logout with server revocation against https://opengen.dev. Source apps/cli 0.1.2 at 484d99f (2026-11-30) verified unauthenticated pricing (178 routes)/catalog/deployments/operations, live browser PKCE login, authenticated status/balance/models.schema, a bounded live openai/gpt-image-2 text-to-image generation (1K, low quality; $0.005985 settled) via generate → job wait → job get → job recover --idempotency-key, and first-party /media PNG delivery (?utm_source=test resilient). Authenticated login, long-lived CLI token refresh, upload/edit flows, and paid generation on published @opengen-dev/cli 0.1.4 (and post-publish 0.1.3) remain separately unverified. New personal workspaces start with $0 managed credit. Do not pass tokens in command arguments, URLs or checked-in files.',
    verification: {
      cardLabel: 'Live browser login + generation verified',
      badge: 'LIVE GENERATION VERIFIED',
      matrixEvidence:
        'Source apps/cli 0.1.2 at 484d99f (2026-11-30): unauthenticated pricing (178 routes)/catalog, live browser login, bounded openai/gpt-image-2 1K low-quality generate/wait/get/recover ($0.005985 settled), and first-party /media PNG delivery (?utm_source=test) verified; published @opengen-dev/cli 0.1.2 (2026-11-28) clean npm install, login, read-only doctor/balance/catalog search, and logout revocation verified',
      detailEvidence:
        'Published @opengen-dev/cli 0.1.4 (2026-12-02): verified clean isolated npm install and live unauthenticated pricing/collections/catalog get against https://opengen.dev; source apps/cli 0.1.2 at 484d99f (2026-11-30): verified unauthenticated pricing (178 routes)/catalog/deployments/operations, live browser PKCE login, authenticated status/balance/models.schema, bounded live openai/gpt-image-2 text-to-image (1K, low quality; $0.005985 settled) via generate → job wait → job get → job recover --idempotency-key, and first-party /media PNG delivery (with ?utm_source=test) against https://opengen.dev; published @opengen-dev/cli 0.1.2 (2026-11-28) verified clean npm install, login, read-only doctor/balance/catalog search, and logout revocation. Authenticated login, long-lived CLI token refresh, upload/edit flows, and paid generation on published @opengen-dev/cli 0.1.4 (and post-publish 0.1.3) remain separately unverified.',
    },
    source: { label: 'OpenGen MCP & CLI guide', url: '/docs/mcp' },
    snippet: (origin) => ({
      label: 'Sign in, diagnose your workspace, and search the catalog',
      code: `export OPENGEN_API_URL="${origin}"\nopengen login\nopengen doctor\nopengen catalog search "gpt-image-2"`,
    }),
    secondarySnippet: () => ({
      label: 'Submit once with a persisted idempotency key',
      code: `cat <<'EOF' > request.json\n{\n  "modelId": "openai/gpt-image-2",\n  "operation": "text-to-image",\n  "input": {\n    "prompt": "A matte ceramic teapot on dark slate, studio lighting",\n    "resolution": "1K",\n    "quality": "low"\n  },\n  "billing": "managed",\n  "maxCostMicros": 50000\n}\nEOF\n\n# After confirming route, published rate and balance (save OPENGEN_IDEMPOTENCY_KEY once and reuse it on retry):\nopengen generate --input request.json --idempotency-key "\${OPENGEN_IDEMPOTENCY_KEY:?Set and save a unique ID before submitting}"`,
    }),
  },
];

export function findAgentClient(slug: string): AgentClient | undefined {
  return agentClients.find((client) => client.slug === slug);
}

/**
 * Formats an intent-rich SEO `<title>` for `/docs/clients/[client]` pages (38–58 chars).
 * Keeps native MCP vs CLI-first (`pi`, `cli`) setup paths accurate without duplicating `OpenGen`.
 */
export function buildClientSetupTitle(client: Pick<AgentClient, 'slug' | 'name'>): string {
  if (client.slug === 'cli') {
    return 'CLI & REST API Setup — Image, Video & Audio | OpenGen';
  }
  if (client.slug === 'pi') {
    return 'pi CLI Setup — Image, Video & Audio API | OpenGen';
  }
  const full = `${client.name} MCP Setup — Image, Video & Audio | OpenGen`;
  if (full.length <= 60) return full;
  return `${client.name} MCP & CLI Setup | OpenGen`;
}

/**
 * Returns the universal copy-paste setup prompt shown at the top of Agents & AI Tools.
 */
export function universalAgentSetupPrompt(origin: string): string {
  return `Set up OpenGen using ${origin}/llms.txt (MCP server: ${origin}/mcp). Connect my workspace with OAuth, check my available balance, and show me a model I can run.`;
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
      return `Help me connect OpenGen to ChatGPT using ${guideUrl}. Walk me through adding ${mcpUrl} as a custom OAuth MCP plugin, then check my workspace balance.`;
    case 'claude':
      return `Help me connect OpenGen to Claude using ${guideUrl}. Walk me through adding ${mcpUrl} as a custom remote OAuth connector, then check my workspace balance.`;
    case 'claude-code':
      return `Set up OpenGen in Claude Code following ${guideUrl}: add the HTTP MCP server at ${mcpUrl}, guide me through OAuth login, and verify my workspace balance.`;
    case 'cursor':
      return `Set up OpenGen in Cursor following ${guideUrl}: add ${mcpUrl} to my MCP config without overwriting other servers, guide me through OAuth sign-in, and check my workspace balance.`;
    case 'codex':
      return `Set up OpenGen in Codex following ${guideUrl}: register the Streamable HTTP MCP server at ${mcpUrl} with OAuth DCR, guide me through login, and verify my workspace balance.`;
    case 'muse':
      return `Set up OpenGen in Muse Code following ${guideUrl}: add ${mcpUrl} as a streamable-http MCP server, run OAuth login, and verify the OpenGen tools load.`;
    case 'openclaw':
      return `Set up OpenGen in OpenClaw following ${guideUrl}: add ${mcpUrl} as a Streamable HTTP MCP server with OAuth, guide me through sign-in, and check MCP diagnostics.`;
    case 'hermes':
      return `Set up OpenGen in Hermes Agent following ${guideUrl}: register ${mcpUrl} with OAuth, guide me through browser consent, and run hermes mcp test opengen.`;
    case 'opencode':
      return `Set up OpenGen in OpenCode following ${guideUrl}: merge the remote MCP entry for ${mcpUrl} into opencode.json, guide me through OAuth login, and verify opencode mcp list.`;
    case 'pi':
      return `Set up OpenGen for pi following ${guideUrl}: install @opengen-dev/cli in an isolated prefix, guide me through ${cliLogin}, and run opengen doctor.`;

    case 'grok-bot':
      return `Help me connect OpenGen to Grok Bot using ${guideUrl}. Walk me through adding ${mcpUrl} as a custom Remote HTTPS MCP connector with OAuth, then check my workspace balance.`;
    case 'cli':
      return `Set up the OpenGen CLI following ${guideUrl}: install @opengen-dev/cli, guide me through ${cliLogin}, and run opengen doctor.`;
    default:
      return `Set up OpenGen in ${client.name} using ${guideUrl} (MCP server: ${mcpUrl}), complete OAuth login, and check my workspace balance.`;
  }
}
