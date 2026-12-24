import { setupLine } from '../../agent-setup-prompt';
import type { AgentClient } from './clients';
import { connectActions, type ConnectAction } from './connect-actions';
import type { ConnectAssistant, ConnectPress } from './connect-event';

export type GuideStep = { title: string; help: string };
export type GuideAnswer = { question: string; answer: string };

/** The words at the top of a guide. Everything longer lives further down the page. */
export type GuideContent = {
  /** What people call it: "Paste this into Claude Code". */
  app: string;
  heading: string;
  lead: string;
  steps: readonly [GuideStep, GuideStep, GuideStep];
  /** Limits of the maker's own plans, or where else the setup works. */
  extra?: GuideAnswer;
};

const approve: GuideStep = {
  title: 'Approve the sign-in',
  help: 'Your browser opens. Choose the workspace that pays. You can remove access at any time.',
};
const ask = (app: string): GuideStep => ({
  title: 'Ask for a picture',
  help: `In your own words. ${app} tells you the price and waits for your yes.`,
});

const steps: Record<string, GuideContent['steps']> = {
  claude: [
    {
      title: 'Press Add to Claude',
      help: 'Claude opens with OpenGen filled in. Select Add, then Connect.',
    },
    approve,
    ask('Claude'),
  ],
  chatgpt: [
    {
      title: 'Add a custom MCP server',
      help: 'In ChatGPT on the web, open your plugins, select the plus button, then Add custom MCP server.',
    },
    {
      title: 'Paste the address and create it',
      help: 'Name it OpenGen, choose OAuth, accept the notice, then Create as a plugin and install it.',
    },
    {
      title: 'Ask for a picture',
      help: 'Approve the sign-in in your browser, then type @OpenGen in a new chat.',
    },
  ],
  cursor: [
    {
      title: 'Press Add to Cursor',
      help: 'Cursor opens and asks you to confirm. Your other servers stay as they are.',
    },
    approve,
    ask('Cursor'),
  ],
  'grok-bot': [
    {
      title: 'Add a custom connector',
      help: 'In the Grok Bot app, open Connect apps. Choose Remote HTTPS and paste the address.',
    },
    { ...approve, help: 'Select Add plugin, then Authenticate. Choose the workspace that pays.' },
    ask('Grok Bot'),
  ],
  instinct: [
    {
      title: 'Ask if it can add a server',
      help: 'Ask Instinct whether your workspace can add a remote MCP server.',
    },
    {
      title: 'Give it the read-only address',
      help: 'It needs no sign-in, and it can only look up models and prices.',
    },
    {
      title: 'Ask for two video models',
      help: 'To make something, use the Playground or an assistant that can sign in.',
    },
  ],
  cli: [
    {
      title: 'Run the commands',
      help: 'They install the CLI and open the sign-in page. You need Node 22.12 or later.',
    },
    approve,
    {
      title: 'Make a picture',
      help: 'Use the example further down. It is refused if it costs more than you allow.',
    },
  ],
};

const extras: Record<string, GuideAnswer> = {
  claude: {
    question: 'Does it work on my Claude plan?',
    answer:
      'A free Claude plan holds one custom connector. On Team and Enterprise, an owner adds it first at claude.ai/admin-settings/connectors.',
  },
  chatgpt: {
    question: 'Does it work on my ChatGPT plan?',
    answer:
      'If Add custom MCP server is missing, your plan or workspace doesn’t allow it yet. On Business, only admins and owners can add one.',
  },
  'claude-code': {
    question: 'I already added OpenGen to Claude',
    answer: 'If you use the same account, Claude Code has it too.',
  },
  codex: {
    question: 'Where else does this work?',
    answer: 'The ChatGPT desktop app and the Codex IDE extension share this setup.',
  },
  cursor: {
    question: 'Does it work in Grok Build?',
    answer: 'Yes. Grok Build is Cursor’s new name, and the same button works there.',
  },
};

/** Assistants that run commands, so one pasted line can do the whole setup. */
export const runsCommands = ({ kind, slug }: AgentClient) =>
  kind === 'Local agent' && slug !== 'cursor';

export function guideContent(client: AgentClient): GuideContent {
  const app =
    client.slug === 'muse' ? 'Muse Code' : client.slug === 'cli' ? 'the CLI' : client.name;
  const extra = extras[client.slug];
  const own = steps[client.slug] ?? [
    {
      title: `Paste the line into ${app}`,
      help: `${app} adds OpenGen and opens the sign-in page.`,
    },
    approve,
    {
      title: 'Ask for a picture',
      help: 'The setup makes the first one. If your session needs a restart, paste the line again.',
    },
  ];
  const text = client.publicDiscoveryOnly
    ? {
        heading: `Compare image and video models in ${app}`,
        lead: `${app} can look up OpenGen’s models and prices. To make a picture, use the Playground or another assistant.`,
      }
    : client.slug === 'cli'
      ? {
          heading: 'Make images and video from your terminal',
          lead: 'One command makes a picture or a video. Another shows the price before you pay.',
        }
      : {
          heading: `Make images and video in ${app}`,
          lead: runsCommands(client)
            ? `Just ask. ${app} picks a model and tells you the price before you pay.`
            : `Ask in your chat. ${app} picks an OpenGen model and tells you the price before you pay.`,
        };
  return { app, ...text, steps: own, ...(extra && { extra }) };
}

/** The one large button of a guide. */
export type MainAction = {
  assistant: ConnectAssistant;
  action: ConnectPress['action'];
  label: string;
  /** A second line inside the button, when pressing it does more than the label says. */
  note?: string;
  /** What a phone shows instead of the note. */
  phoneNote?: string;
} & ({ href: string; copies?: string; text?: undefined } | { text: string; href?: undefined });

/**
 * ChatGPT has no link that fills OpenGen in, so its button copies the address on the way. It only
 * takes custom servers on the web, not in its phone app:
 * https://help.openai.com/en/articles/12584461
 */
export function connectChatgpt(action: ConnectAction): MainAction {
  return {
    assistant: 'chatgpt',
    action: 'open',
    label: 'Connect ChatGPT',
    note: 'Copies our address, opens your plugins',
    phoneNote: 'Needs a computer',
    href: action.link!.href,
    copies: action.copy!.text,
  };
}

export function mainAction(client: AgentClient, origin: string): MainAction {
  const own = connectActions(origin).find(({ guide }) => guide === client.slug)!;
  const assistant = own.id;
  if (runsCommands(client))
    return {
      assistant,
      action: 'copy_setup_prompt',
      label: 'Copy setup prompt',
      text: setupLine(origin),
    };
  if (own.link?.adds)
    return { assistant, action: 'add', label: own.link.label, href: own.link.href };
  if (own.id === 'chatgpt') return connectChatgpt(own);
  const { label, text } = own.copy!;
  return client.slug === 'cli'
    ? { assistant, action: 'copy_command', label, text }
    : { assistant, action: 'copy_address', label: `${label} for ${client.name}`, text };
}
