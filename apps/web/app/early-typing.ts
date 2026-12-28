'use client';

import { useLayoutEffect, type RefObject } from 'react';

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type EarlyText = { text: string; start: number | null; end: number | null; turn: number };

const selector = '[data-early-typing]';
/** The text and caret of each marked field in use, until its component has taken it over. */
const typed = new WeakMap<Field, EarlyText | 'taken'>();
let turns = 0;

const isCheckbox = (field: Field): field is HTMLInputElement => field.type === 'checkbox';

/** The text or the choice in a field. A checkbox has the text “on” while it is ticked. */
function current(field: Field) {
  if (isCheckbox(field)) return field.checked ? 'on' : '';
  return field.value;
}

/** The text or the choice that the server sent. */
function sent(field: Field) {
  if (isCheckbox(field)) return field.defaultChecked ? 'on' : '';
  if (!(field instanceof HTMLSelectElement)) return field.defaultValue;
  const options = Array.from(field.options);
  return (options.find((option) => option.defaultSelected) ?? options[0])?.value ?? '';
}

function remember(field: Field) {
  const known = typed.get(field);
  if (known === 'taken') return;
  const text = current(field);
  typed.set(field, {
    text,
    start: 'selectionStart' in field ? field.selectionStart : null,
    end: 'selectionEnd' in field ? field.selectionEnd : null,
    turn: known?.text === text ? known.turn : ++turns,
  });
}

if (typeof document !== 'undefined') {
  // This runs before React takes over the page, so each field still knows what the server sent.
  // The order matters, for example when a new link takes back a choice that belongs to the old one.
  const edited = (field: Field) => window.openGenEarlyClicks?.edited(field) ?? 0;
  Array.from(document.querySelectorAll<Field>(selector))
    .filter((field) => field === document.activeElement || current(field) !== sent(field))
    .sort((a, b) => edited(a) - edited(b))
    .forEach(remember);
  // A key or a click can move the caret without changing the text. `selectionchange` would also
  // report the moves that React makes. The window hears of an event before React, which takes over a
  // field that is in use before it passes the event on.
  for (const type of ['input', 'keyup', 'click'])
    window.addEventListener(
      type,
      ({ target }) => {
        for (const node of new Set([target, document.activeElement]))
          if (node instanceof Element && node.matches(selector)) remember(node as Field);
      },
      true,
    );
}

function take(field: Field) {
  const early = typed.get(field);
  typed.set(field, 'taken');
  if (!early || early === 'taken') return;
  const edited = early.text !== sent(field);
  // Writing the same number again would drop the end of a half-typed “0.”.
  if (edited && current(field) !== early.text) {
    if (isCheckbox(field)) field.checked = !!early.text;
    else field.value = early.text;
  }
  if ('setSelectionRange' in field && early.start !== null && document.activeElement === field)
    field.setSelectionRange(early.start, early.end);
  return edited ? { field, text: early.text, turn: early.turn } : undefined;
}

/**
 * React does not report text that was typed into a server-rendered field before it took over the
 * page. A controlled field loses that text, and a filled one moves the caret to its start. Mark
 * such a field with `data-early-typing`, point `ref` at it or at an element around it, and store
 * the text in `apply`. With several fields, the text that was changed last comes last. Numbers,
 * sliders and dropdowns work the same way, and so do checkboxes, with the text “on” or none. Turn
 * `autoComplete` off, or the browser can put an old value back after a reload, which looks like
 * early typing.
 */
export function useEarlyTyping(
  ref: RefObject<HTMLElement | null>,
  apply: (text: string, field: Field) => void,
) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const fields = root.matches(selector) ? [root] : root.querySelectorAll(selector);
    Array.from(fields as Iterable<Field>, take)
      .filter((early) => early !== undefined)
      .sort((a, b) => a.turn - b.turn)
      .forEach(({ text, field }) => apply(text, field));
    // Only the first render can follow early typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
