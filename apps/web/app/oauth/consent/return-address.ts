/**
 * Where the approval page may send the person after their answer. The server validated the full
 * registered address; the page additionally binds the origin that it showed.
 *
 * A sign-in from another device has nowhere to return to: the program waits elsewhere and asks for
 * the answer itself. The person then stays on OpenGen, on the page that says what to do next.
 */
export function returnAddress(
  redirectTo: string,
  shown: { redirectOrigin: string; otherDevice?: boolean },
  pageOrigin: string,
): URL {
  const target = new URL(redirectTo);
  const allowed = shown.otherDevice
    ? target.origin === pageOrigin && target.pathname === '/oauth/device'
    : target.origin === shown.redirectOrigin;
  if (!allowed) throw new Error('The client redirect changed. Start again from your agent.');
  return target;
}
