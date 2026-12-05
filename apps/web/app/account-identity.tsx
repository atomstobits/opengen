'use client';

import { useEffect, useState } from 'react';
import type { BrowserSession } from './gateway-access';

export interface AccountDisplay {
  isPersonal: boolean;
  headerLabel: string;
  menuKicker: string;
  menuPrimary: string;
  menuSecondary: string | null;
  sidebarTitle: string;
  sidebarSecondary: string | null;
  showWorkspaceCode: boolean;
  monogram: string;
  avatarUrl: string | null;
}

function safeHttpsAvatarUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('https://') || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.href.length > 2048
    ) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

function formatHandle(handle: string | undefined, issuer: string | undefined): string | null {
  if (!handle) return null;
  const trimmed = handle.trim();
  if (!trimmed) return null;
  if (issuer === 'https://github.com' && !trimmed.startsWith('@')) {
    return `@${trimmed}`;
  }
  return trimmed;
}

function initialFrom(value: string): string {
  const clean = value.replace(/^@/, '');
  return (clean.match(/[A-Za-z0-9]/)?.[0] ?? 'O').toUpperCase();
}

/**
 * Resolves human-friendly account/workspace labels and avatar URL from the browser session,
 * preferring GitHub handle / verified email over raw `user-*` workspace UUIDs.
 */
export function resolveAccountDisplay(
  session: BrowserSession | null,
  resolvedWorkspaceName?: string | null,
): AccountDisplay {
  const workspaceId = session?.workspaceId?.trim() || '';
  const isPersonal = workspaceId.startsWith('user-');
  const issuer = session?.identity?.issuer;
  const subject = session?.identity?.subject;
  const isGitHub = issuer === 'https://github.com';

  const handle = formatHandle(session?.profile?.handle, issuer);
  const email = session?.profile?.email?.trim() || null;
  const primaryPerson = isGitHub ? handle || email : email || handle;
  const secondaryPerson = isGitHub
    ? handle && email
      ? email
      : null
    : email && handle && handle !== email
      ? handle
      : null;

  const explicitAvatar = safeHttpsAvatarUrl(session?.profile?.avatarUrl);
  const githubFallbackAvatar =
    isGitHub && subject && /^\d+$/.test(subject)
      ? `https://avatars.githubusercontent.com/u/${subject}?s=80`
      : null;
  const avatarUrl = explicitAvatar ?? githubFallbackAvatar;

  const teamLabel = resolvedWorkspaceName?.trim() || workspaceId || 'Workspace';

  const headerLabel = primaryPerson ? primaryPerson : isPersonal ? 'Personal' : teamLabel;

  const menuKicker = isPersonal ? 'ACCOUNT' : 'TEAM WORKSPACE';
  const menuPrimary = primaryPerson ? primaryPerson : isPersonal ? 'Personal workspace' : teamLabel;
  const menuSecondary = !isPersonal && primaryPerson ? teamLabel : secondaryPerson;

  const sidebarTitle = isPersonal
    ? primaryPerson || resolvedWorkspaceName?.trim() || 'Personal workspace'
    : teamLabel;
  const sidebarSecondary = isPersonal ? secondaryPerson : null;

  const monogramSource = isPersonal ? primaryPerson || 'P' : teamLabel || 'T';

  return {
    isPersonal,
    headerLabel,
    menuKicker,
    menuPrimary,
    menuSecondary,
    sidebarTitle,
    sidebarSecondary,
    showWorkspaceCode: !isPersonal,
    monogram: initialFrom(monogramSource),
    avatarUrl,
  };
}

export function UserAvatar({
  avatarUrl,
  monogram,
  size,
  className,
}: {
  avatarUrl: string | null;
  monogram: string;
  size: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [avatarUrl]);

  return (
    <span className={className} aria-hidden="true">
      {avatarUrl && !failed ? (
        <img
          src={avatarUrl}
          alt=""
          width={size}
          height={size}
          referrerPolicy="no-referrer"
          decoding="async"
          onError={() => setFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      ) : (
        monogram
      )}
    </span>
  );
}
