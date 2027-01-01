'use client';
import { useEffect, useState } from 'react';
import { useHeaderSession } from '../header-session';
import { hasWorkspaceAuthority, privateWorkspaceHeaders } from '../dashboard/activity-view';
import { readApiJson } from '../dashboard/api-response';

export const agents = [
  ['claude', 'Claude'],
  ['chatgpt', 'ChatGPT'],
  ['grok', 'Grok'],
  ['codex', 'Codex'],
  ['cursor', 'Cursor'],
  ['muse', 'Muse Code'],
  ['claude-code', 'Claude Code'],
] as const;

export type State = 'guest' | 'checking' | 'setup' | 'authorized' | 'limited' | 'unknown';
type Grant = {
  client_name: string;
  resource?: string | null;
  scopes: string[];
  revoked_at: string | null;
  expires_at: string;
};
type Summary = { key: string; state: 'loaded' | 'error'; grants: Grant[] };
function matches(name: string, slug: string) {
  const id = name.trim().toLowerCase().replace(/[ _]+/g, '-');
  return (
    id === slug ||
    (slug === 'grok' && ['grok', 'grok-bot', 'grok-build', 'xai-grok'].includes(id)) ||
    (slug === 'muse' && id === 'muse-code') ||
    (slug === 'codex' && ['openai-codex', 'codex-cli', 'openai-codex-cli'].includes(id))
  );
}
export function useAgentAccess() {
  const { session, checkingAuthority } = useHeaderSession();
  const signed = Boolean(session?.authenticated);
  const workspaceId = session?.workspaceId ?? null,
    recoveryScope = session?.recoveryScope;
  const read = Boolean(session?.scopes?.includes('read'));
  const canGenerate = Boolean(session?.scopes?.includes('generate'));
  const key = JSON.stringify([workspaceId, recoveryScope, read, canGenerate]);
  const [data, setData] = useState<Summary | null>(null);
  const [rev, refresh] = useState(0);
  useEffect(() => {
    const authority = { workspaceId, recoveryScope };
    if (!signed || checkingAuthority || !read || !hasWorkspaceAuthority(authority)) {
      setData(null);
      return;
    }
    const ctrl = new AbortController();
    setData(null);
    let timeout: number | undefined;
    const retry = () => refresh((i) => i + 1);
    window.addEventListener('focus', retry);
    fetch('/api/oauth/grants', {
      cache: 'no-store',
      headers: privateWorkspaceHeaders(authority),
      signal: ctrl.signal,
    })
      .then((r) =>
        readApiJson<Grant[]>(r, 'Could not check authorizations', { signal: ctrl.signal }),
      )
      .then((values) => {
        if (ctrl.signal.aborted) return;
        if (!Array.isArray(values)) throw Error('Invalid grant list');
        const now = Date.now();
        const grants = values.filter(
          (v) =>
            v.revoked_at === null &&
            Date.parse(v.expires_at) > now &&
            typeof v.client_name === 'string' &&
            Array.isArray(v.scopes),
        );
        setData({ key, state: 'loaded', grants });
        const next = Math.min(...grants.map((v) => Date.parse(v.expires_at)));
        if (Number.isFinite(next))
          timeout = window.setTimeout(retry, Math.min(next - now + 50, 2147483647));
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setData({ key, state: 'error', grants: [] });
      });
    return () => {
      ctrl.abort();
      window.clearTimeout(timeout);
      window.removeEventListener('focus', retry);
    };
  }, [key, workspaceId, recoveryScope, checkingAuthority, signed, read, rev]);
  function status(slug: string): State {
    if (checkingAuthority) return 'checking';
    if (!signed) return 'guest';
    if (!read || !hasWorkspaceAuthority({ workspaceId, recoveryScope })) return 'unknown';
    if (!data || data.key !== key) return 'checking';
    if (data.state === 'error') return 'unknown';
    const granted = data.grants.filter(
      (v) => matches(v.client_name, slug) && Date.parse(v.expires_at) > Date.now(),
    );
    if (!granted.length) return 'setup';
    return canGenerate &&
      granted.some(
        (v) =>
          !v.resource?.endsWith('/mcp/readonly') &&
          v.scopes.includes('read') &&
          v.scopes.includes('generate'),
      )
      ? 'authorized'
      : 'limited';
  }
  return {
    status,
    recheck: () => refresh((i) => i + 1),
    canSignUp: session?.oidcEnabled !== false,
    selected:
      agents.find(([s]) => status(s) === 'authorized')?.[0] ??
      agents.find(([s]) => status(s) === 'limited')?.[0] ??
      'claude',
  };
}
