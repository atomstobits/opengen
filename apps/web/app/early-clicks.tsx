'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

declare global {
  interface Window {
    /** Set by the script below, until React has taken over the page. */
    openGenEarlyClicks?: { take(): EarlyClick[] };
  }
}

type EarlyClick = { button: HTMLButtonElement; wasOn: boolean };

const on =
  '[aria-pressed="true"], [aria-checked="true"], [aria-expanded="true"], [data-early-click-on]';

// This is in the HTML ahead of the page, because a click leaves no trace that a later script could
// read. It listens where a click ends, on the window. When React takes over during a click and
// handles that click itself, `take` has run by then and the click is not counted twice.
const recorder = `(() => {
  const clicks = new Map();
  const forget = (...kinds) => {
    for (const [button, { kind }] of clicks) if (kinds.includes(kind)) clicks.delete(button);
  };
  const click = ({ target }) => {
    forget('open');
    const button = target.closest?.('button');
    const marked = button?.closest('[data-early-click]');
    if (!marked) return;
    clicks.delete(button);
    clicks.set(button, { kind: marked.dataset.earlyClick, wasOn: button.matches('${on}') });
  };
  const input = () => forget('open', 'text');
  addEventListener('click', click);
  addEventListener('input', input);
  window.openGenEarlyClicks = {
    take() {
      removeEventListener('click', click);
      removeEventListener('input', input);
      const early = [...clicks].map(([button, { wasOn }]) => ({ button, wasOn }));
      clicks.clear();
      return early;
    },
  };
})()`;

/**
 * A click on a server-rendered button is lost when it comes before React has taken over the page.
 * This repeats such clicks once, in their order, on buttons that carry `data-early-click` or stand
 * in an element that does:
 *
 * - `data-early-click` for a choice, a tab or a part of the page that opens in place;
 * - `data-early-click="text"` when the button fills a text field, so that text typed after the
 *   click stays;
 * - `data-early-click="open"` when it opens a menu or a window, which must not appear late over
 *   something else: any later click or typing cancels it.
 *
 * A button that was off when it was clicked and has come on by itself, for example from the address
 * or from a preference, gets no second click: that would switch it off again. A switch without an
 * ARIA state shows with `data-early-click-on` that it is on.
 *
 * Only mark buttons that change what the page shows. Never mark one that starts a job, signs in,
 * pays or changes anything on the server. A copy button cannot work either: the browser asks for a
 * live click.
 */
export function EarlyClicks() {
  const early = useRef<EarlyClick[]>([]);
  useLayoutEffect(() => {
    early.current.push(...(window.openGenEarlyClicks?.take() ?? []));
  }, []);
  useEffect(() => {
    // The rest of the page comes first: it stores text that was typed early (`useEarlyTyping`) and
    // starts to listen for events.
    setTimeout(() => {
      for (const { button, wasOn } of early.current.splice(0))
        if (wasOn || !button.matches(on)) flushSync(() => button.click());
    });
  }, []);
  return <script dangerouslySetInnerHTML={{ __html: recorder }} />;
}
