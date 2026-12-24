const entities: Record<string, string> = {
  '&amp;': '&',
  '&gt;': '>',
  '&lt;': '<',
  '&quot;': '"',
  '&#x27;': "'",
};

/**
 * The words a person reads in markup that React made. React escapes every `<` and `>` in text and
 * attributes, so each one here starts or ends a tag. `gap` goes where a tag was.
 */
export function renderedText(html: string, gap = ''): string {
  let text = '';
  let at = 0;
  while (at < html.length) {
    const tag = html.indexOf('<', at);
    if (tag < 0) return decode(text + html.slice(at));
    text += html.slice(at, tag) + gap;
    const unread = ['script', 'style'].find((name) => html.startsWith(`<${name}`, tag));
    const from = unread ? html.indexOf(`</${unread}`, tag) : tag;
    const end = from < 0 ? -1 : html.indexOf('>', from);
    if (end < 0) break;
    at = end + 1;
  }
  return decode(text);
}
// One pass, so an escaped "&amp;lt;" stays the "&lt;" that the person sees.
const decode = (text: string) =>
  text.replace(/&(?:amp|gt|lt|quot|#x27);/g, (entity) => entities[entity]!);
