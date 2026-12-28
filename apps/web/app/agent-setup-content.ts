import type { PublicSignup, WebPromotionBannerSummary } from './edition-contract';
import { buildLoginHref } from './login-href';
import {
  firstImageStep,
  publicPriceCheck,
  publicSetupPrompt,
  setupEstimate,
} from './agent-setup-prompt';
import { agentClients, findAgentClient } from './docs/clients/clients';
import {
  CODEX_SIGN_IN_FALLBACK,
  addServerCommand,
  connectCommand,
  mcpServersJson,
  type CommandClient,
} from './docs/clients/connect-actions';

export type SetupMode = 'price' | 'workspace';
export type SetupStep = 'prompt' | 'manual' | 'verify' | 'api';
export type SetupChoice = { client: string; mode: SetupMode; step: SetupStep };
export const initialChoice: SetupChoice = { client: 'auto', mode: 'price', step: 'prompt' };

export const setupClients = [
  { slug: 'auto', name: 'Any agent' },
  ...agentClients.map(({ slug, name }) => ({ slug, name: slug === 'muse' ? 'Muse Code' : name })),
  { slug: 'muse-web', name: 'Muse web' },
];

export function supportsWorkspace(client: string) {
  return client !== 'muse-web' && !findAgentClient(client)?.publicDiscoveryOnly;
}

export function clientGuide(client: string) {
  return (
    '/docs/clients' + (client === 'auto' ? '' : '/' + (client === 'muse-web' ? 'muse' : client))
  );
}

type Instruction = { title: string; text: string; next: string; action?: string };

function apiExample(origin: string, workspace: boolean): Instruction {
  if (workspace)
    return {
      title: 'Verify API access',
      action: 'Copy cURL',
      text: `curl -sS "${origin}/v1/doctor" -H "Authorization: Bearer $OPENGEN_API_KEY"`,
      next: 'Use a scoped API key in your server environment. Check the workspace and scopes. Never paste secrets into chat.',
    };
  return {
    title: 'Public estimate',
    action: 'Copy cURL',
    text: `curl -sS "${origin}/v1/pricing/estimate" \\\n  -H 'Content-Type: application/json' \\\n  --data '${JSON.stringify(setupEstimate, null, 2)}'`,
    next: 'Run in a terminal. Check estimateOnly and compare eligible prices in micro-USD before rounding. This verifies API access only.',
  };
}

// The public instructions always omit credentials, even when the client guide
// also documents OAuth. Workspace snippets come from the guide itself.
function manual(origin: string, client: string, workspace: boolean): Instruction {
  const name = workspace ? 'opengen' : 'opengen-prices';
  const url = origin + (workspace ? '/mcp' : '/mcp/readonly');
  const auth = workspace
    ? 'Use browser OAuth and confirm the intended workspace. If asked how the app registers, keep the option it detected.'
    : 'Choose no authentication. If login is required, try the public API.';
  const command = (text: string, next: string): Instruction => ({
    title: 'Terminal',
    action: 'Copy command' + (text.includes('\n') ? 's' : ''),
    text,
    next: `Skip add if the server already exists. ${workspace ? 'Approve access in the browser.' : 'No login needed.'} ${next}`,
  });
  // Public prices need no account, so that path only adds the server and never signs in.
  const terminal = (client: CommandClient, next: string) =>
    command(workspace ? connectCommand(client, origin) : addServerCommand(client, name, url), next);
  switch (client) {
    case 'codex':
      return terminal(
        'codex',
        `${workspace ? `${CODEX_SIGN_IN_FALLBACK} ` : ''}Run codex mcp get ${name}, start a fresh task and use Verify.`,
      );
    case 'claude-code':
      return terminal(
        'claude-code',
        `Check claude mcp get ${name} and use Verify in a new session.`,
      );
    case 'muse':
      return terminal('muse', 'Check muse mcp list. Use a fresh Muse Code session.');
    case 'opencode':
      return terminal('opencode', 'Check opencode mcp list and use Verify in a new session.');
    case 'pi':
      return terminal('pi', 'Check pi mcp list, then run /reload in any open session.');
    case 'hermes':
      if (workspace) return terminal('hermes', 'Check hermes mcp test opengen.');
      break;
    case 'openclaw':
      if (workspace) return terminal('openclaw', 'Check openclaw mcp doctor opengen.');
      break;
    case 'cursor':
      return {
        title: 'Merge into existing settings',
        action: 'Copy JSON',
        text: mcpServersJson(name, url),
        next: `Merge the new entry into mcp.json. Keep all other servers. ${auth}`,
      };
    case 'cli':
      return {
        title: 'After CLI installation',
        action: 'Copy commands',
        text: `export OPENGEN_API_URL="${origin}"\nopengen login\nopengen doctor`,
        next: 'Skip login if already connected. Check the workspace and scopes with opengen doctor.',
      };
  }
  const steps: Record<string, string> = {
    chatgpt:
      'On ChatGPT web (chatgpt.com — custom MCP servers are web-only), open Plugins, add a custom MCP server, then enable it in a new chat.',
    claude:
      'Open Customize → Connectors on claude.ai or Claude Desktop (once connected, it syncs across Claude Mobile, Desktop & Web), add a custom connector, and enable it.',
    'grok-bot': 'In Connect apps, add a custom MCP server using Remote HTTPS.',
    openclaw: 'In Control UI, add a Streamable HTTP server under Settings → MCP.',
    hermes: 'Add the URL in Hermes MCP settings, then run hermes mcp test opengen-prices.',
    instinct:
      'Only try this if Instinct accepts custom remote servers. Compatibility is unverified.',
  };
  return {
    title: 'Streamable HTTP URL',
    action: 'Copy URL',
    text: url,
    next: `${steps[client] ?? 'Add this URL in your agent’s MCP settings.'} ${auth}`,
  };
}

export interface AgentDialogCtaLink {
  readonly label: string;
  readonly href: string;
  readonly nofollow: boolean;
}

export interface AgentDialogWorkspaceCta {
  readonly primary: AgentDialogCtaLink;
  readonly secondary: AgentDialogCtaLink;
  readonly showSignupNote: boolean;
  readonly offer: WebPromotionBannerSummary | null;
}

export function buildWorkspaceDialogCta({
  signedIn,
  oidcDisabled,
  initialSignup,
  promotionOffer,
  labels = { signup: 'Sign up free', generationSignup: 'Sign up for free generations' },
}: {
  signedIn: boolean;
  oidcDisabled: boolean;
  initialSignup?: PublicSignup;
  promotionOffer?: WebPromotionBannerSummary | null;
  labels?: { readonly signup: string; readonly generationSignup: string };
}): AgentDialogWorkspaceCta {
  if (signedIn) {
    return {
      primary: { label: 'Open Playground', href: '/playground', nofollow: false },
      secondary: { label: 'Manage API keys', href: '/app/keys', nofollow: false },
      showSignupNote: false,
      offer: null,
    };
  }
  if (oidcDisabled) {
    return {
      primary: { label: 'Open API keys', href: '/app/keys', nofollow: false },
      secondary: { label: 'Try in Playground', href: '/playground', nofollow: false },
      showSignupNote: false,
      offer: null,
    };
  }
  const offer =
    promotionOffer?.requiresSignUp && (promotionOffer.freeQuotaLimit ?? 0) > 0
      ? promotionOffer
      : null;
  const signupHref =
    offer?.ctaHref ?? initialSignup?.href ?? buildLoginHref({ returnTo: '/app/keys' });
  return {
    primary: {
      label: offer ? labels.generationSignup : labels.signup,
      href: signupHref,
      nofollow: signupHref.startsWith('/auth/login'),
    },
    secondary: { label: 'Try in Playground', href: '/playground', nofollow: false },
    showSignupNote: true,
    offer,
  };
}

export function setupInstruction(origin: string, choice: SetupChoice): Instruction {
  const { client, step } = choice;
  const workspace = choice.mode === 'workspace' && (step === 'api' || supportsWorkspace(client));
  const cli = client === 'cli';
  if (step === 'api') return apiExample(origin, workspace);
  if (client === 'muse-web' || (cli && !workspace)) {
    const sample = apiExample(origin, false);
    const next =
      client === 'muse-web'
        ? 'If hosted Muse has no custom connector, try this HTTP request in a terminal or choose Muse Code.'
        : 'Use a terminal for the public check. Select Connect workspace to use the CLI.';
    return step === 'prompt'
      ? {
          title: 'Give this to your agent',
          text: `Use this public API dry run to compare the cheapest eligible routes in USD. Report API access only. No login or generation.\n${sample.text}`,
          next,
        }
      : { ...sample, next };
  }
  if (step === 'manual') return manual(origin, client, workspace);
  if (client === 'instinct') {
    return {
      title: 'Check compatibility',
      text: `If Instinct supports remote MCP, try ${origin}/mcp/readonly without credentials. Use find_models to list two video models. If unavailable, report that setup is pending. Do not sign in or generate.`,
      next: 'Only public discovery is documented for Instinct. Use the API if custom connectors are unavailable.',
    };
  }
  if (cli)
    return step === 'verify'
      ? {
          title: 'Verify CLI access',
          text: `OPENGEN_API_URL="${origin}" opengen doctor`,
          action: 'Copy command',
          next: 'Confirm the workspace and granted scopes. This checks the CLI only.',
        }
      : {
          title: 'Give this to your agent',
          text: `Use ${origin}${clientGuide(client)}.md to check my OpenGen CLI access. Ask before installation. Guide me through browser login only if needed, then run opengen doctor. Never request secrets or submit a job.`,
          next: 'Complete login in your own terminal. Review the workspace and granted scopes.',
        };
  if (step === 'verify') {
    return {
      title: 'Paste in a fresh session',
      text: workspace
        ? 'Check the OpenGen tools available now. Use balance only to confirm the authorized workspace. If it fails, give one recovery step. Never request secrets or spend money.'
        : `Check this session for OpenGen tools. ${publicPriceCheck()} Include route IDs. If unavailable, say MCP is unverified. No login, edits or generation.`,
      next: workspace
        ? 'Balance proves workspace read access only. Check scopes before requesting generation.'
        : 'A price from the HTTP API alone does not confirm MCP access.',
    };
  }
  const guide =
    client === 'auto'
      ? ''
      : `Use the ${client === 'muse' ? 'Muse Code' : findAgentClient(client)?.name} guide at ${origin}${clientGuide(client)}.md for client steps. `;
  return {
    title: 'Give this to your agent',
    text:
      guide +
      (workspace
        ? `Help me connect my workspace at ${origin}/mcp. Reuse existing access. Ask before changing settings. Let me authorize in the browser and select the workspace. After consent, use balance only to confirm the workspace. Then, with the prompt “${setupEstimate.input.prompt}”, ${firstImageStep()} Never ask for secrets or add credit.`
        : publicSetupPrompt(origin)),
    next: workspace
      ? 'Approve the workspace in your browser. Your agent then offers one image and waits for your yes.'
      : 'First you get a free price check, with no sign-in. Then your agent offers to connect and make one image. It waits for your yes and stops if the image is not free.',
  };
}
