import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getGuideBySlug, listDocsBySection } from '@media-router/docs';
import { pageMetadata } from '../../../seo';
import { DocPageView } from '../../doc-page-view';

// The price tables follow scheduled supplier prices.
export const revalidate = 3600;

type Props = {
  params: Promise<{ slug: string }>;
};

export function generateStaticParams() {
  return listDocsBySection('guides').map((page) => ({
    slug: page.frontmatter.slug,
  }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const page = getGuideBySlug(slug);
  if (!page) {
    return { title: 'Page Not Found | OpenGen', robots: { index: false, follow: false } };
  }
  return pageMetadata({
    title: page.frontmatter.title,
    description: page.frontmatter.description,
    path: page.frontmatter.path,
    markdownPath: `${page.frontmatter.path}.md`,
  });
}

export default async function GuideDetailPage({ params }: Props) {
  const { slug } = await params;
  const page = getGuideBySlug(slug);
  if (!page) notFound();

  return (
    <DocPageView
      page={page}
      breadcrumbs={[
        { name: 'OpenGen', path: '/' },
        { name: 'Docs', path: '/docs' },
        { name: 'Guides', path: '/docs#guides' },
        { name: page.frontmatter.h1.replace(/\.$/, ''), path: page.frontmatter.path },
      ]}
    />
  );
}
