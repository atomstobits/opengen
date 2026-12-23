/** Never says whether a key exists: unknown, expired and revoked keys all get the same reply. */
export const rejectedCredentialMessage =
  'The API key or sign-in sent with this request was not accepted. It may be mistyped, expired or revoked.';
export const missingCredentialMessage =
  'No API key or sign-in was sent. Send a key as Authorization: Bearer <key>.';

/** What a refused caller needs next, at this gateway. One without sign-in has no pages to sign up on. */
export function unauthorizedLinks(
  publicUrl: string,
  signInEnabled: boolean,
  docsPath: string,
): { signUpUrl?: string; apiKeysUrl?: string; docsUrl: string } {
  const at = (path: string) => new URL(path, publicUrl).href;
  return {
    ...(signInEnabled
      ? { signUpUrl: at('/auth/login?returnTo=%2Fapp%2Fkeys'), apiKeysUrl: at('/app/keys') }
      : {}),
    docsUrl: at(docsPath),
  };
}
