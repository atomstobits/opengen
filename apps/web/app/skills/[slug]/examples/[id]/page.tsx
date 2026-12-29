import { ExampleText } from '../../../../example-viewer';
import { publishedExamples, skillSnapshot } from '../../../published-examples';
import { notFound } from 'next/navigation';
import {
  canonicalUrl,
  JsonLd,
  pageMetadata,
  skillExampleVideoStructuredData,
} from '../../../../seo';
import { SiteHeader, Footer, Icon } from '../../../../ui';
import { ModelIcon } from '../../../../brand-icons';
import { SkillWatch } from '../../../skill-rail';
import {
  galleryPath,
  watchPath,
  composerPath,
  sourceMetric,
  lengthLabel,
  platform,
  exampleModelName,
} from '../../../example-paths';
import g from '../../../skill-rail.module.css';
type Props = { params: Promise<{ slug: string; id: string }> };
export const revalidate = 3600;
export function generateStaticParams() {
  return publishedExamples().map((ex) => ({ slug: 'reverse-video', id: ex.id }));
}
async function read(params: Props['params']) {
  const { slug, id } = await params;
  const ex = publishedExamples(slug, await skillSnapshot()).find((item) => item.id === id);
  if (slug !== 'reverse-video' || !ex) notFound();
  return ex;
}
export async function generateMetadata({ params }: Props) {
  const ex = await read(params);
  return pageMetadata({
    title: ex.title + ' | OpenGen',
    description: ex.summary,
    path: watchPath(ex.id),
    markdownPath: watchPath(ex.id) + '.md',
    image: { url: ex.media.replicaPosterUrl, alt: ex.title },
  });
}
export default async function WatchPage({ params }: Props) {
  const ex = await read(params);
  const metric = sourceMetric(ex);
  const url = canonicalUrl(watchPath(ex.id));
  const markup = skillExampleVideoStructuredData(ex, url);
  // Bound the related briefs before serializing the client component.
  const others = publishedExamples(ex.skillSlug, await skillSnapshot())
    .filter((x) => x.id !== ex.id)
    .slice(0, 6);
  return (
    <>
      <SiteHeader active="skills" skillLanding />
      {markup && (
        <JsonLd
          data={{ '@context': 'https://schema.org', ...markup, url, '@id': url + '#video' }}
        />
      )}
      <main className={g.directory}>
        <nav aria-label="Breadcrumb">
          <a href="/skills">Skills</a> / <a href={galleryPath}>Reverse Video examples</a>
        </nav>
        <SkillWatch example={ex} others={others}>
          <section className={g.watch}>
            <div className={g.story}>
              <div className={g.byline}>
                <a href={ex.source.postUrl} target="_blank" rel="noreferrer">
                  {ex.source.authorHandle} · {platform(ex)} ↗
                </a>
                {metric && (
                  <span>
                    Original post · <strong>{metric.exact}</strong> · {metric.date} ·{' '}
                    {metric.source}
                  </span>
                )}
              </div>
              <h1>{ex.title}</h1>
              <p>{ex.summary}</p>
            </div>
            <div className={g.launch}>
              <div className={g.facts}>
                <span>{lengthLabel(ex)}</span>
                <span>{ex.workflow.shotCount} shots</span>
                <strong>{ex.source.aspectRatio}</strong>
              </div>
              <a href={composerPath(ex.id)} className={g.primary}>
                Use in Reverse Video <Icon name="arrow" size={18} />
              </a>
              <small>This loads the reference and instructions. No generation starts.</small>
            </div>
            <div className={g.brief}>
              <ExampleText heading text={ex.workflow.brief} kind="brief" />
            </div>
            <aside className={g.credits}>
              <h2>Models used</h2>
              <div className={g.models}>
                {ex.workflow.models.map((model) => (
                  <span key={model}>
                    <ModelIcon modelId={model} inline size={17} />
                    {exampleModelName(model)}
                  </span>
                ))}
              </div>
              <a href={watchPath(ex.id) + '.md'}>
                View as Markdown <Icon name="arrow" size={14} />
              </a>
            </aside>
          </section>
        </SkillWatch>
      </main>
      <Footer />
    </>
  );
}
