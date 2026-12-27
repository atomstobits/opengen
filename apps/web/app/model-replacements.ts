import { getModel, seriesHref } from '@media-router/catalog';
import type { Model } from '@media-router/contracts';
import { playgroundHref } from './links';

export type ReplacementLink = { id: string; name: string; href: string };

/** What to use instead of a model that ends, as links to the model pages or to the Playground. */
export function replacementLinks(model: Model, to: 'page' | 'playground'): ReplacementLink[] {
  return (model.lifecycle?.replacements ?? []).flatMap((id) => {
    const href = to === 'page' ? seriesHref(id) : playgroundHref(id);
    const name = getModel(id)?.name;
    return name && href ? [{ id, name, href }] : [];
  });
}
