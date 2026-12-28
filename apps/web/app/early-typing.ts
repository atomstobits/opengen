'use client';

import { useLayoutEffect, type RefObject } from 'react';

type Field = HTMLInputElement | HTMLTextAreaElement;
type EarlyText = { text: string; start: number | null; end: number | null };

const selector = '[data-early-typing]';
/** The text and caret of each marked field in use, until its component has taken it over. */
const typed = new WeakMap<Field, EarlyText | 'taken'>();

function remember(field: Field) {
  if (typed.get(field) !== 'taken')
    typed.set(field, { text: field.value, start: field.selectionStart, end: field.selectionEnd });
}

if (typeof document !== 'undefined') {
  // This runs before React takes over the page, so `defaultValue` is still what the server sent.
  for (const field of document.querySelectorAll<Field>(selector))
    if (field.value !== field.defaultValue || field === document.activeElement) remember(field);
  // A key or a click can move the caret without changing the text. `selectionchange` would also
  // report the moves that React makes.
  for (const type of ['input', 'keyup', 'click'])
    document.addEventListener(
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
  const edited = early.text !== field.defaultValue;
  if (edited) field.value = early.text;
  if (early.start !== null && document.activeElement === field)
    field.setSelectionRange(early.start, early.end);
  return edited ? early.text : undefined;
}

/**
 * React does not report text that was typed into a server-rendered field before it took over the
 * page. A controlled field loses that text, and a filled one moves the caret to its start. Mark
 * such a field with `data-early-typing`, point `ref` at it or at an element around it, and store
 * the text in `apply`.
 */
export function useEarlyTyping(
  ref: RefObject<HTMLElement | null>,
  apply: (text: string, field: Field) => void,
) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const fields = root.matches(selector) ? [root] : root.querySelectorAll(selector);
    for (const field of fields as Iterable<Field>) {
      const text = take(field);
      if (text !== undefined) apply(text, field);
    }
    // Only the first render can follow early typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
