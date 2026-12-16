import type { BrowserSession } from './gateway-access';

// A public sample URL defines every control except the user's edited text. Keep
// that text in the originating tab, scoped to the same workspace and identity.
export const GUIDE_TRANSFER = 'opengen.playground.v1:guide-text';
const lifetime = 60_000;

function scope(session: BrowserSession | null) {
  if (!session || session.checkingAuthority || session.unavailable) return null;
  if (!session.authenticated) return 'anonymous';
  if (!session.workspaceId || !session.recoveryScope) return null;
  return JSON.stringify([
    session.workspaceId,
    session.recoveryScope,
    [...(session.scopes ?? [])].sort(),
  ]);
}

export function storeGuideText(
  href: string,
  prompt: string,
  session: BrowserSession | null,
  storage: Storage,
) {
  const owner = scope(session);
  if (!owner || !prompt.trim()) return;
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  const target = href + '#guide-' + nonce;
  storage.setItem(GUIDE_TRANSFER, JSON.stringify({ target, owner, prompt, savedAt: Date.now() }));
  return target;
}

export function takeGuideText(
  target: string,
  session: BrowserSession,
  storage: Storage,
): string | undefined {
  const raw = storage.getItem(GUIDE_TRANSFER);
  if (!raw) return;
  storage.removeItem(GUIDE_TRANSFER);
  const owner = scope(session);
  if (!owner) return;
  try {
    const value = JSON.parse(raw);
    const age = Date.now() - value.savedAt;
    if (
      value.target === target &&
      value.owner === owner &&
      Number.isSafeInteger(value.savedAt) &&
      age >= 0 &&
      age <= lifetime &&
      typeof value.prompt === 'string' &&
      value.prompt.trim()
    )
      return value.prompt;
  } catch {
    // Ignore invalid tab data.
  }
}
