import { firstRequestCurl, type FirstRequest } from './first-request';

export const FIRST_KEY_DAYS = 30;

/** The copy that the press on “Create key and copy the command” started. */
export interface FirstCopy {
  /** True when the command is on the clipboard. */
  done: Promise<boolean>;
  stop: () => void;
}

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
 * A command that costs money is copied only when its price was already on the page. After `signal`
 * ends, nothing is copied: the person has copied something else by then.
 */
export async function copyFirstCommand({
  key,
  answer,
  shown,
  origin,
  signal,
}: {
  key: Promise<{ id: string; token: string }>;
  answer: Promise<FirstRequest | null>;
  /** What the page showed at the moment of the press. */
  shown: FirstRequest | null;
  origin: string;
  signal: AbortSignal;
}): Promise<boolean> {
  const command = Promise.all([key, answer]).then(([{ id, token }, first]) => {
    signal.throwIfAborted();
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
    return !signal.aborted;
  } catch {
    try {
      const text = await command;
      signal.throwIfAborted();
      await navigator.clipboard.writeText(text);
      return !signal.aborted;
    } catch {
      return false;
    }
  }
}
