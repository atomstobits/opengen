import type { Model } from '@media-router/contracts';
import { ProviderIcon } from './brand-icons';
import { Icon } from './ui';
import examples from './series-examples.json';
import styles from './series-quote.module.css';

// Render source links on the server. A related model or a cross-model idea
// is inspiration, never verification that a particular route generated it.
const sources: Record<string, { title: string; kind: string; link: string }[]> = examples;
export function SeriesExamples({ models }: { models: Model[] }) {
  const groups = models.flatMap((m) =>
    sources[m.id]?.length ? [{ model: m, items: sources[m.id]! }] : [],
  );
  if (!groups.length) return null;
  return (
    <section id="examples" className={styles.examples} aria-labelledby="example-title">
      <h2 id="example-title">Examples</h2>
      <p>
        Explore source prompts and reference media. Related models and cross-model ideas show what
        to try. They don’t establish support for this exact variant.
      </p>
      {groups.map(({ model, items }, i) => (
        <details key={model.id} open={i === 0}>
          <summary>
            <ProviderIcon providerId={model.id.split('/')[0]!} size={19} />
            {model.name}
            <small>{items.length} examples</small>
            <Icon name="chevron" size={16} />
          </summary>
          <ol>
            {items.map(({ title, kind, link }, index) => (
              <li key={index}>
                <a href={link} target="_blank" rel="noreferrer">
                  <span>{title}</span>
                  <small>
                    {kind} ·{' '}
                    {link.startsWith('/')
                      ? 'OpenGen'
                      : new URL(link).hostname.replace(/^www\./, '')}
                  </small>
                  <Icon name="external" size={14} />
                </a>
              </li>
            ))}
          </ol>
        </details>
      ))}
    </section>
  );
}
export function countExamples(ids: readonly string[]) {
  return ids.reduce((count, id) => count + (sources[id]?.length ?? 0), 0);
}
