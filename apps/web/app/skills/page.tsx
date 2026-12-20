import { webEdition } from '@opengen/web-edition';
import { JsonLd, canonicalUrl, pageMetadata, siteOrigin, skillsHubStructuredData } from '../seo';
import { SKILLS_HUB_FAQS, SKILLS_HUB_SEO, listPublishedMcpSkills } from './skill-catalog-ui';
import { SkillsPlayground } from './skills-playground';

export const metadata = pageMetadata({
  title: SKILLS_HUB_SEO.title,
  description: SKILLS_HUB_SEO.description,
  path: '/skills',
  image: {
    url: canonicalUrl('/skills/reverse-video/opengraph-image'),
    width: 1200,
    height: 630,
    alt: 'OpenGen MCP Skills Playground — zero-local-install multi-step AI workflows',
  },
});

export default function SkillsPlaygroundPage() {
  const skills = listPublishedMcpSkills();
  const examples = skills.flatMap((skill) => webEdition.getSkillExamplesSync?.(skill.slug) ?? []);
  return (
    <>
      <JsonLd
        data={skillsHubStructuredData({
          name: 'OpenGen MCP Skills Playground',
          description: SKILLS_HUB_SEO.description,
          reviewedAt: SKILLS_HUB_SEO.reviewedAt,
          skills,
          faqs: SKILLS_HUB_FAQS,
          examples,
        })}
      />
      <SkillsPlayground
        mode="hub"
        initialSkillSlug="reverse-video"
        initialOrigin={siteOrigin()}
        examples={examples}
      />
    </>
  );
}
