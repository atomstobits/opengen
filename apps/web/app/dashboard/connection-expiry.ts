import { mcpConnectionMaximumDays } from '@media-router/contracts';
import { isTimestampExpired } from './dialog-focus';

/** Using a connection moves its expiry until it reaches the limit counted from approval. */
export function connectionExpiry(
  grant: { created_at: string; expires_at: string; ends_with_key?: boolean },
  nowMs: number,
  format: (value: string) => string,
): string {
  const date = format(grant.expires_at);
  if (isTimestampExpired(grant.expires_at, nowMs, true)) return `Expired ${date}`;
  if (grant.ends_with_key) return `Ends ${date} with its API key`;
  const limit = Date.parse(grant.created_at) + mcpConnectionMaximumDays * 86_400_000;
  return Date.parse(grant.expires_at) >= limit
    ? `Reconnect by ${date}`
    : `Expires ${date} if not used`;
}
