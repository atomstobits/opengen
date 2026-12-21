import { publishedExamples } from './published-examples';
import { preconnect } from 'react-dom';
import { JsonLd, canonicalUrl, pageMetadata, siteOrigin, skillsHubStructuredData } from '../seo';
import { SKILLS_HUB_FAQS, SKILLS_HUB_SEO, listPublishedMcpSkills } from './skill-catalog-ui';
import { SkillsHome } from './skills-home';

export const metadata = pageMetadata({
  title: SKILLS_HUB_SEO.title,
  description: SKILLS_HUB_SEO.description,
  path: '/skills',
  image: {
    url: canonicalUrl('/skills/reverse-video/opengraph-image'),
    width: 1200,
    height: 630,
    alt: 'Reverse Video with OpenGen MCP Skills',
  },
});

export default function SkillsPlaygroundPage() {
  const skills = listPublishedMcpSkills();
  const examples = publishedExamples();
  if (examples.length)
    preconnect(new URL(examples[0]!.media.originalPosterUrl, siteOrigin()).origin);
  return (
    <>
      <JsonLd
        data={skillsHubStructuredData({
          name: 'OpenGen MCP Skills — Reverse Video',
          description: SKILLS_HUB_SEO.description,
          reviewedAt: SKILLS_HUB_SEO.reviewedAt,
          skills,
          faqs: SKILLS_HUB_FAQS,
          examples,
        })}
      />
      <SkillsHome examples={examples} origin={siteOrigin()} />
    </>
  );
}
