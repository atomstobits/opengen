import type { CSSProperties } from 'react';

const AGENT_ICON_FILES: Record<string, string> = {
  chatgpt: '/agent-icons/chatgpt.svg',
  claude: '/agent-icons/claude.svg',
  'claude-code': '/agent-icons/claude-code.svg',
  cursor: '/agent-icons/cursor.svg',
  codex: '/agent-icons/codex.svg',
  muse: '/agent-icons/muse.svg',
  openclaw: '/agent-icons/openclaw.svg',
  hermes: '/agent-icons/hermes.svg',
  opencode: '/agent-icons/opencode.svg',
  pi: '/agent-icons/pi.svg',
  'grok-bot': '/agent-icons/grok-bot.svg',
  cli: '/agent-icons/cli.svg',
};

const PROVIDER_ICON_FILES: Record<string, string> = {
  alibaba: '/provider-icons/alibaba.svg',
  bytedance: '/provider-icons/bytedance.svg',
  byteplus: '/provider-icons/byteplus.svg',
  kling: '/provider-icons/kling.svg',
  minimax: '/provider-icons/minimax.svg',
  fal: '/provider-icons/fal.svg',
  pika: '/provider-icons/pika.svg',
  runway: '/provider-icons/runway.svg',
  replicate: '/provider-icons/replicate.svg',
  google: '/provider-icons/google.svg',
  openai: '/provider-icons/openai.svg',
  xai: '/provider-icons/xai.svg',
  bfl: '/provider-icons/bfl.svg',
  qwen: '/provider-icons/qwen.svg',
  clarity: '/provider-icons/clarity.svg',
  bria: '/provider-icons/bria.svg',
};

export function agentIconSrc(slug: string): string | null {
  return AGENT_ICON_FILES[slug] ?? null;
}

export function providerIconSrc(providerId: string): string | null {
  return PROVIDER_ICON_FILES[providerId.toLowerCase()] ?? null;
}

/**
 * Shared agent icon component ensuring the same agent uses the exact same SVG mark
 * across the home hero, comparison modal, /docs/clients, /docs/clients/[client], docs sidebar, and /app/apps.
 */
export function AgentIcon({
  slug,
  fallback,
  size = 18,
  className,
  style,
}: {
  slug: string;
  fallback?: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const src = agentIconSrc(slug);
  if (src) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        decoding="async"
        className={className}
        style={{ display: 'block', flexShrink: 0, objectFit: 'contain', ...style }}
      />
    );
  }
  return (
    <span aria-hidden="true" className={className} style={style}>
      {fallback ?? slug.slice(0, 2).toUpperCase()}
    </span>
  );
}

/**
 * Shared provider icon component used across Provider keys (BYOK), /providers, and Playground.
 */
export function ProviderIcon({
  providerId,
  fallback,
  size = 20,
  className,
  style,
}: {
  providerId: string;
  fallback?: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const src = providerIconSrc(providerId);
  if (src) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        className={className}
        style={{ display: 'block', flexShrink: 0, objectFit: 'contain', ...style }}
      />
    );
  }
  return (
    <span aria-hidden="true" className={className} style={style}>
      {fallback ?? providerId.slice(0, 2).toUpperCase()}
    </span>
  );
}
