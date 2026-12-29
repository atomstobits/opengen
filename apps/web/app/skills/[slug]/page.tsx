import { notFound } from 'next/navigation';
import { featureSkillSlugs } from '@media-router/contracts';
import { canonicalUrl, pageMetadata } from '../../seo';
import { findPublishedMcpSkill } from '../skill-catalog-ui';
import { SkillsLanding } from '../skills-landing';

export const revalidate = 3600;

export function generateStaticParams() {
  return featureSkillSlugs.filter((slug) => slug !== 'reverse-video').map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const skill = findPublishedMcpSkill(slug);
  if (!skill) {
    return pageMetadata({
      title: 'Skill Not Found | OpenGen',
      description: 'Requested OpenGen MCP skill was not found.',
      path: `/skills/${slug}`,
      noindex: true,
    });
  }
  return pageMetadata({
    title: skill.seoTitle,
    description: skill.seoDescription,
    markdownPath: '/skills/' + skill.slug + '.md',
    path: `/skills/${skill.slug}`,
    image: {
      url: canonicalUrl(`/skills/${skill.slug}/opengraph-image`),
      width: 1200,
      height: 630,
      alt: `${skill.title} MCP Skill — zero-local-install multi-step workflow on OpenGen`,
    },
  });
}

export default async function SkillDetailPlaygroundPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const skill = findPublishedMcpSkill(slug);
  if (!skill) notFound();
  return <SkillsLanding skill={skill} />;
}
