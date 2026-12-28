'use client';

import { useEffect } from 'react';
import { flushSync } from 'react-dom';

declare global {
  interface Window {
    /** Set by the script below. */
    openGenEarlyClicks?: {
      /** The early clicks, which count as repeated from then on. */
      take(): EarlyClick[];
      /** A number that is higher the later somebody changed the field, or 0. */
      edited(field: Element): number;
    };
  }
}

type EarlyClick = { button: HTMLButtonElement; wasOn: boolean; detail: number };

const on =
  '[aria-pressed="true"], [aria-checked="true"], [aria-expanded="true"], [data-early-click-on]';

// This is in the HTML ahead of the page, because a click leaves no trace that a later script could
// read. It listens on the window, ahead of React, and keeps the clicks on marked buttons to itself
// until `take`. So each of them counts once and in its order, also while React takes over.
const recorder = `(() => {
  const clicks = new Map();
  const edits = new WeakMap();
  let edit = 0;
  const forget = (test) => {
    for (const [button, early] of clicks) if (test(early)) clicks.delete(button);
  };
  const click = (event) => {
    forget(({ kind }) => kind === 'open');
    const button = event.target.closest?.('button');
    const marked = button?.closest('[data-early-click]');
    if (!marked) return;
    event.stopImmediatePropagation();
    clicks.delete(button);
    clicks.set(button, {
      kind: marked.dataset.earlyClick,
      field: marked.parentElement,
      wasOn: button.matches('${on}'),
      detail: event.detail,
    });
  };
  const input = ({ target }) => {
    edits.set(target, ++edit);
    const number = ['number', 'range'].includes(target.type);
    forget(({ kind, field }) => kind || (number && field.contains(target)));
  };
  addEventListener('click', click, true);
  addEventListener('input', input, true);
  window.openGenEarlyClicks = {
    take() {
      removeEventListener('click', click, true);
      const early = [...clicks].map(([button, { wasOn, detail }]) => ({ button, wasOn, detail }));
      clicks.clear();
      return early;
    },
    // The code that stores early typing can load after the clicks are repeated.
    edited: (field) => edits.get(field) ?? 0,
  };
})()`;

/**
 * A click on a server-rendered button is lost when it comes before React has taken over the page.
 * This repeats such clicks once, in their order, on buttons that carry `data-early-click` or stand
 * in an element that does:
 *
 * - `data-early-click` for a choice, a tab or a part of the page that opens in place. A number that
 *   is typed or set with a slider next to it afterwards cancels it;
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
  useEffect(() => {
    // The rest of the page comes first: it stores text that was typed early (`useEarlyTyping`) and
    // starts to listen for events.
    setTimeout(() => {
      for (const { button, wasOn, detail } of window.openGenEarlyClicks?.take() ?? [])
        if (wasOn || !button.matches(on))
          // `button.click()` would look like a key press, which has no `detail`.
          flushSync(() =>
            button.dispatchEvent(
              new MouseEvent('click', { bubbles: true, cancelable: true, detail }),
            ),
          );
    });
  }, []);
  return <script dangerouslySetInnerHTML={{ __html: recorder }} />;
}
