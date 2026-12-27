import { preconnect } from 'react-dom';
import { JsonLd, siteOrigin, skillDetailStructuredData, skillsHubStructuredData } from '../seo';
import { publishedExamples, skillSnapshot } from './published-examples';
import {
  SKILLS_HUB_FAQS,
  SKILLS_HUB_SEO,
  listPublishedMcpSkills,
  type McpSkillCatalogCard,
} from './skill-catalog-ui';
import { BlenderVideoSkill } from './blender-video-skill';
import { SkillsHome } from './skills-home';
import { SkillsPlayground } from './skills-playground';

// The directory opens with Reverse Video and links to the other skills. Reverse Video
// keeps the same composer at its permanent address.
export async function SkillsLanding({ skill }: { skill?: McpSkillCatalogCard }) {
  const skills = listPublishedMcpSkills();
  const active = skill ?? skills.find((item) => item.slug === 'reverse-video');
  const reverseVideo = active?.slug === 'reverse-video';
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
        faqs: reverseVideo ? SKILLS_HUB_FAQS : skill.faqs,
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
  return (
    <>
      <JsonLd data={data} />
      {reverseVideo ? (
        <SkillsHome
          pagePath={skill ? '/skills/reverse-video' : '/skills'}
          examples={examples}
          origin={origin}
        />
      ) : skill?.slug === 'blender-video' ? (
        <BlenderVideoSkill skill={skill} origin={origin} />
      ) : (
        <SkillsPlayground
          mode={skill ? 'detail' : 'hub'}
          initialSkillSlug={skill?.slug}
          initialOrigin={origin}
          examples={examples}
        />
      )}
    </>
  );
}
