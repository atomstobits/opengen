import type { CSSProperties } from 'react';

const AGENT_ICON_FILES: Record<string, string> = {
  chatgpt: '/agent-icons/chatgpt.svg',
  claude: '/agent-icons/claude.svg',
  'claude-code': '/agent-icons/claude-code.svg',
  cursor: '/agent-icons/cursor.svg',
  codex: '/agent-icons/codex.svg',
  muse: '/agent-icons/muse.svg',
  // Official touch icon from https://instinct.com/apple-touch-icon.png
  instinct: '/agent-icons/instinct.png',
  openclaw: '/agent-icons/openclaw.svg',
  hermes: '/agent-icons/hermes.svg',
  opencode: '/agent-icons/opencode.svg',
  pi: '/agent-icons/pi.svg',
  grok: '/agent-icons/grok-bot.svg',
  'grok-bot': '/agent-icons/grok-bot.svg',
  cli: '/agent-icons/cli.svg',
};

const PROVIDER_ICON_FILES: Record<string, string> = {
  alibaba: '/provider-icons/alibaba.svg',
  atlascloud: '/provider-icons/atlascloud.svg',
  elevenlabs: '/provider-icons/elevenlabs.svg',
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
  anthropic: '/agent-icons/claude.svg',
  opengen: '/brand/opengen-mark-on-dark.svg',
  xai: '/provider-icons/xai.svg',
  bfl: '/provider-icons/bfl.svg',
  qwen: '/provider-icons/qwen.svg',
  clarity: '/provider-icons/clarity.svg',
  bria: '/provider-icons/bria.svg',
  meta: '/provider-icons/meta.svg',
  tripo: '/provider-icons/tripo.svg',
  meshy: '/provider-icons/meshy.svg',
  tencent: '/provider-icons/tencent.svg',
  hyper3d: '/provider-icons/hyper3d.svg',
  microsoft: '/provider-icons/microsoft.svg',
  speridlabs: '/provider-icons/speridlabs.svg',
  vast: '/provider-icons/vast.svg',
  robbyant: '/provider-icons/robbyant.svg',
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
        loading="lazy"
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
  loading = 'lazy',
}: {
  providerId: string;
  fallback?: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
  loading?: 'lazy' | 'eager';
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
        loading={loading}
        decoding="async"
        className={className}
        style={{ display: 'block', flexShrink: 0, objectFit: 'contain', ...style }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        display: 'inline-grid',
        placeItems: 'center',
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: 4,
        background: 'var(--raised)',
        border: '1px solid var(--line-subtle)',
        color: 'var(--ink)',
        fontFamily: 'var(--display)',
        fontSize: Math.max(10, Math.round(size * 0.52)),
        lineHeight: 1,
        ...style,
      }}
    >
      {fallback ?? providerId.slice(0, 2).toUpperCase()}
    </span>
  );
}

// A model's mark follows its exact ID, independent of the serving route.
export function ModelIcon({
  modelId,
  size = 20,
  inline = false,
  loading = 'lazy',
}: {
  modelId: string;
  size?: number;
  inline?: boolean;
  loading?: 'lazy' | 'eager';
}) {
  const providerId = modelId.split('/')[0]!;
  return (
    <ProviderIcon
      providerId={providerId}
      size={size}
      loading={loading}
      style={
        inline
          ? {
              display: providerIconSrc(providerId) ? 'inline-block' : 'inline-grid',
              verticalAlign: '-0.16em',
              marginInlineEnd: '0.4em',
            }
          : undefined
      }
    />
  );
}

// Model Context Protocol contributors, https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/favicon.svg
// Original strokes without the favicon background, inheriting the foreground.
export function McpIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      viewBox="7 7 166 166"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="11.0667"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M23.5996 85.2532L86.2021 22.6507C94.8457 14.0071 108.86 14.0071 117.503 22.6507C126.147 31.2942 126.147 45.3083 117.503 53.9519L70.2254 101.23" />
      <path d="M70.8789 100.578L117.504 53.952C126.148 45.3083 140.163 45.3083 148.806 53.952L149.132 54.278C157.776 62.9216 157.776 76.9357 149.132 85.5792L92.5139 142.198C89.6327 145.079 89.6327 149.75 92.5139 152.631L104.14 164.257" />
      <path d="M101.853 38.3013L55.553 84.6011C46.9094 93.2447 46.9094 107.258 55.553 115.902C64.1966 124.546 78.2106 124.546 86.8543 115.902L133.154 69.6025" />
    </svg>
  );
}
