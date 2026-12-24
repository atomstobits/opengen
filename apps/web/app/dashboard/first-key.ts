import { firstRequestCurl, type FirstRequest } from './first-request';

export const FIRST_KEY_DAYS = 30;

/** What the one-press key can do. The page says the same in words beside the button. */
export const firstKeyRequest = (now = Date.now()) => ({
  name: 'My first key',
  scopes: ['read', 'generate'],
  expiresAt: new Date(now + FIRST_KEY_DAYS * 86_400_000).toISOString(),
});

/**
 * Copies the first command as soon as the key and the live price are known, and says whether that
 * worked. Call it inside the press: Safari refuses a copy that only starts after a request.
 *
 * A command that costs money is copied only when its price was already on the page.
 */
export async function copyFirstCommand({
  key,
  answer,
  shown,
  origin,
}: {
  key: Promise<{ id: string; token: string }>;
  answer: Promise<FirstRequest | null>;
  /** What the page showed at the moment of the press. */
  shown: FirstRequest | null;
  origin: string;
}): Promise<boolean> {
  const command = Promise.all([key, answer]).then(([{ id, token }, first]) => {
    if (!first || (first.kind !== 'free' && first !== shown)) throw new Error('Nothing to copy.');
    return firstRequestCurl({ origin, token, keyId: id, request: first.request });
  });
  // A browser without a clipboard never waits for the command.
  command.catch(() => {});
  try {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write)
      throw new Error('This browser copies plain text only.');
    const text = command.then((value) => new Blob([value], { type: 'text/plain' }));
    // The browser may refuse the copy before the text is there, and then nobody waits for it.
    text.catch(() => {});
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]);
    return true;
  } catch {
    try {
      await navigator.clipboard.writeText(await command);
      return true;
    } catch {
      return false;
    }
  }
}
