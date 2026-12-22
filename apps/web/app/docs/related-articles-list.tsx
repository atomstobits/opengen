import { RELATED_ARTICLES_HEADING, relatedArticles } from './related-articles';

export function RelatedArticles({ path, className }: { path: string; className?: string }) {
  const articles = relatedArticles(path);
  if (articles.length === 0) return null;
  return (
    <section className={className} aria-labelledby="related-articles">
      <h2 id="related-articles">{RELATED_ARTICLES_HEADING}</h2>
      <ul>
        {articles.map(({ label, href }) => (
          <li key={href}>
            <a href={href}>{label}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
