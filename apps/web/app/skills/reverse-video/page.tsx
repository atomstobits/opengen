import { notFound } from 'next/navigation';
import { canonicalUrl, pageMetadata } from '../../seo';
import { findPublishedMcpSkill } from '../skill-catalog-ui';
import { ReverseVideoLanding } from '../reverse-video-landing';

export const revalidate = 3600;

export function generateMetadata() {
  const skill = findPublishedMcpSkill('reverse-video');
  if (!skill) {
    return pageMetadata({
      title: 'Skill Not Found | OpenGen',
      description: 'Requested OpenGen MCP skill was not found.',
      path: '/skills/reverse-video',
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

export default function ReverseVideoSkillPage() {
  const skill = findPublishedMcpSkill('reverse-video');
  if (!skill) notFound();
  return <ReverseVideoLanding skill={skill} />;
}
