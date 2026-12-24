/**
 * What is counted when someone presses a button on a setup guide. Every value comes from a fixed
 * list here, so no address, prompt or other text can ever be sent.
 */
export const CONNECT_EVENT = 'connect_action_clicked';

export const connectAssistants = [
  'claude',
  'chatgpt',
  'cursor',
  'vscode',
  'grok',
  'grok-bot',
  'lm-studio',
  'goose',
  'zed',
  'jetbrains',
  'devin-desktop',
  'instinct',
  'claude-code',
  'codex',
  'muse',
  'hermes',
  'opencode',
  'openclaw',
  'pi',
  'grok-build',
  'antigravity',
  'gemini',
  'cli',
  'other',
] as const;

export const connectPresses = [
  'add',
  'open',
  'copy_command',
  'copy_address',
  'copy_setup_prompt',
  'try_prompt',
  'copy_prompt',
] as const;

export const connectPlaces = ['first_screen', 'sticky_bar', 'steps', 'examples', 'hub'] as const;

export type ConnectAssistant = (typeof connectAssistants)[number];
export type ConnectPlace = (typeof connectPlaces)[number];
export type ConnectPress = {
  assistant: ConnectAssistant;
  action: (typeof connectPresses)[number];
  place: ConnectPlace;
};

const oneOf = <T extends string>(list: readonly T[], value: string | undefined): T | undefined =>
  list.find((item) => item === value);

/** Goes on a button or link. One listener on the page reads it, so plain links stay plain links. */
export const pressAttribute = ({ assistant, action, place }: ConnectPress) => ({
  'data-press': `${assistant} ${action} ${place}`,
});

export function readPress(value: string | null | undefined): ConnectPress | null {
  const [first, second, third, ...rest] = (value ?? '').split(' ');
  const assistant = oneOf(connectAssistants, first);
  const action = oneOf(connectPresses, second);
  const place = oneOf(connectPlaces, third);
  return assistant && action && place && rest.length === 0 ? { assistant, action, place } : null;
}
