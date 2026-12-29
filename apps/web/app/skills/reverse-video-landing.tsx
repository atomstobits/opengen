import { preconnect } from 'react-dom';
import { JsonLd, siteOrigin, skillDetailStructuredData, skillsHubStructuredData } from '../seo';
import { publishedExamples, skillSnapshot } from './published-examples';
import {
  SKILLS_HUB_FAQS,
  SKILLS_HUB_SEO,
  listPublishedMcpSkills,
  type McpSkillCatalogCard,
} from './skill-catalog-ui';
import { SkillsHome } from './skills-home';

// Dedicated server landing for Reverse Video (/skills and /skills/reverse-video) so
// Next.js does not bundle BlenderVideoSkill, SkillsPlayground, or their CSS into
// the primary Reverse Video routes.
export async function ReverseVideoLanding({ skill }: { skill?: McpSkillCatalogCard }) {
  const skills = listPublishedMcpSkills();
  const active = skill ?? skills.find((item) => item.slug === 'reverse-video');
  const snapshot = await skillSnapshot();
  const examples = active
    ? publishedExamples(active.slug, snapshot)
    : skills.flatMap((item) => publishedExamples(item.slug, snapshot));
  const origin = siteOrigin();
  if (examples.length) preconnect(new URL(examples[0]!.media.originalPosterUrl, origin).origin);
  const data = skill
    ? skillDetailStructuredData({
        slug: skill.slug,
        title: skill.title,
        description: skill.seoDescription,
        skillDocPath: skill.skillDocPath,
        reviewedAt: skill.reviewedAt,
        tools: skill.tools,
        faqs: SKILLS_HUB_FAQS,
        examples,
      })
    : skillsHubStructuredData({
        name: 'OpenGen MCP Skills — Reverse Video',
        description: SKILLS_HUB_SEO.description,
        reviewedAt: SKILLS_HUB_SEO.reviewedAt,
        skills,
        faqs: SKILLS_HUB_FAQS,
        examples,
      });
  const otherSkills = skills
    .filter((item) => item.slug !== 'reverse-video')
    .map(({ slug, title, tagline }) => ({ slug, title, tagline }));

  return (
    <>
      <JsonLd data={data} />
      <SkillsHome
        pagePath={skill ? '/skills/reverse-video' : '/skills'}
        examples={examples}
        origin={origin}
        otherSkills={otherSkills}
      />
    </>
  );
}
