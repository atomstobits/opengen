import type { SearchResult } from './home-price-data';

function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// Favor exact variants over other members of the same family. Keep the
// featured order for equal matches, including an empty search.
export function searchModels(models: readonly SearchResult[], query: string) {
  const term = normalize(query);
  if (!term) return query.trim() ? [] : models;
  const compact = term.replaceAll(' ', '');
  const words = term.split(' ');

  function rank(model: SearchResult) {
    const name = normalize(model.name);
    const id = normalize(model.id);
    if (term === name || term === id) return 0;
    const slug = normalize(model.id.slice(model.id.lastIndexOf('/') + 1));
    const labels = [name, id, slug, ...model.aliases.map(normalize)];
    const joined = labels.map((label) => label.replaceAll(' ', ''));
    if (joined.includes(compact)) return 1;
    if (name.startsWith(term) || name.endsWith(' ' + term)) return 2;
    if (name.includes(term) || joined[0]!.includes(compact)) return 3;
    // Match separate words at boundaries so “H3 Max” doesn't find every MiniMax model.
    const tokens = [...labels, ...joined, normalize(model.creator), model.modality]
      .join(' ')
      .split(' ');
    return words.every((word) => tokens.some((token) => token.startsWith(word))) ? 4 : null;
  }

  return models
    .flatMap((model) => {
      const score = rank(model);
      return score === null ? [] : [{ model, score }];
    })
    .sort((a, b) => a.score - b.score)
    .map(({ model }) => model);
}
