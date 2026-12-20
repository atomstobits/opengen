import { notFound } from 'next/navigation';
import { featureSkillSlugs } from '@media-router/contracts';
import { webEdition } from '@opengen/web-edition';
import {
  JsonLd,
  canonicalUrl,
  pageMetadata,
  siteOrigin,
  skillDetailStructuredData,
} from '../../seo';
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
    title: skill.seoTitle,
    description: skill.seoDescription,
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
  const examples = webEdition.getSkillExamplesSync?.(skill.slug) ?? [];
  return (
    <>
      <JsonLd
        data={skillDetailStructuredData({
          slug: skill.slug,
          title: skill.title,
          description: skill.seoDescription,
          skillDocPath: skill.skillDocPath,
          reviewedAt: skill.reviewedAt,
          tools: skill.tools,
          faqs: skill.faqs,
          examples,
        })}
      />
      <SkillsPlayground
        mode="detail"
        initialSkillSlug={skill.slug}
        initialOrigin={siteOrigin()}
        examples={examples}
      />
    </>
  );
}
