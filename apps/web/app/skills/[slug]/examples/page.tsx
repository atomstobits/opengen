import { publishedExamples, skillSnapshot } from '../../published-examples';
import { notFound } from 'next/navigation';
import { canonicalUrl, JsonLd, pageMetadata } from '../../../seo';
import { SiteHeader, Footer, Icon } from '../../../ui';
import { SkillGallery } from '../../skill-rail';
import { galleryPath, watchPath } from '../../example-paths';
import g from '../../skill-rail.module.css';

export const revalidate = 3600;
export function generateStaticParams() {
  return publishedExamples().length ? [{ slug: 'reverse-video' }] : [];
}
const title = 'AI video remix examples | Reverse Video | OpenGen';
export const metadata = pageMetadata({
  title,
  description:
    'Compare reference videos with remixes and replicas. See the original post, views and creative direction for each example, then reuse it with your agent.',
  path: galleryPath,
  markdownPath: galleryPath + '.md',
});
export default async function ExamplesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const examples = publishedExamples(slug, await skillSnapshot());
  if (slug !== 'reverse-video' || !examples.length) notFound();
  return (
    <>
      <SiteHeader active="skills" skillLanding />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: title,
          url: canonicalUrl(galleryPath),
          mainEntity: {
            '@type': 'ItemList',
            numberOfItems: examples.length,
            itemListElement: examples.map((e, i) => ({
              '@type': 'ListItem',
              position: i + 1,
              name: e.title,
              url: canonicalUrl(watchPath(e.id)),
            })),
          },
        }}
      />
      <main className={g.directory}>
        <nav aria-label="Breadcrumb">
          <a href="/skills">Skills</a> / <a href="/skills/reverse-video">Reverse Video</a> /
          Examples
        </nav>
        <div className={g.titleRow}>
          <h1>Reverse Video examples</h1>
          <a className={g.primary} href="/skills#composer">
            Use my video <Icon name="arrow" size={16} />
          </a>
        </div>
        <p>
          Watch each original and its result together. Choose an example to start with its reference
          and creative direction.
        </p>
        <SkillGallery examples={examples} />
        <p className={g.note}>
          Views belong to the original posts. See each example for the count date and source.
        </p>
        <a href={galleryPath + '.md'}>Examples as Markdown ↗</a>
      </main>
      <Footer />
    </>
  );
}
