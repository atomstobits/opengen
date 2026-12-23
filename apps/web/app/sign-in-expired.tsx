'use client';

import { useCallback, useRef, useState } from 'react';
import { buildLoginHref, readCachedBrowserSession, type BrowserSession } from './gateway-access';

const linkText = 'Sign in again.';
export const signInExpiredMessage = `Your sign-in has expired. ${linkText}`;

/** The gateway words a 401 for API callers. A person on a page only needs to sign in again. */
export function pageError(response: Pick<Response, 'status'>, gatewayText: string): string {
  return response.status === 401 ? signInExpiredMessage : gatewayText;
}

/** An error as text. An expired sign-in gets a link that comes back to this page. */
export function RequestError({
  text,
  returnTo,
  onSignIn,
}: {
  text: string;
  returnTo?: string;
  onSignIn?: () => void;
}) {
  // A gateway without sign-in has no page to link to; its key form is on the same screen.
  if (!text.startsWith(signInExpiredMessage) || readCachedBrowserSession()?.oidcEnabled === false)
    return <>{text}</>;
  return (
    <>
      {signInExpiredMessage.slice(0, -linkText.length)}
      <a
        className="text-link"
        href={buildLoginHref({ returnTo })}
        rel="nofollow"
        onClick={onSignIn}
      >
        {linkText}
      </a>
      {text.slice(signInExpiredMessage.length)}
    </>
  );
}

/**
 * Tells a sign-in that ran out from signing out. Signing out, here or in another tab, first sends
 * a session with `checkingAuthority`. A sign-in that ran out is simply gone at the next check, and
 * `observe` returns true for it.
 */
export function useSignInExpired() {
  const [expired, setExpired] = useState(false);
  const last = useRef({ authenticated: false, announced: false });
  const observe = useCallback((next: BrowserSession): boolean => {
    if (next.checkingAuthority) {
      last.current.announced = true;
      return false;
    }
    const { authenticated, announced } = last.current;
    last.current = { authenticated: next.authenticated, announced: false };
    const ranOut = !next.authenticated && authenticated && !announced && !next.unavailable;
    if (next.authenticated) setExpired(false);
    else if (ranOut) setExpired(true);
    return ranOut;
  }, []);
  return { expired, observe, dismiss: useCallback(() => setExpired(false), []) };
}
