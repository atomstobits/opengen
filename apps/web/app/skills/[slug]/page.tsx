import { notFound } from 'next/navigation';
import { featureSkillSlugs } from '@media-router/contracts';
import { pageMetadata, siteOrigin } from '../../seo';
import { findPublishedMcpSkill } from '../skill-catalog-ui';
import { SkillsPlayground } from '../skills-playground';

export function generateStaticParams() {
  return featureSkillSlugs.map((slug) => ({ slug }));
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
    title: `${skill.title} — MCP Skills Playground | OpenGen`,
    description: `${skill.summary} MCP-only workflow playground with zero local installs.`,
    path: `/skills/${skill.slug}`,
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
  return <SkillsPlayground initialSkillSlug={skill.slug} initialOrigin={siteOrigin()} />;
}
