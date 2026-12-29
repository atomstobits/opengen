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
import { ReverseVideoLanding } from './reverse-video-landing';

// Handles dynamic /skills/[slug] routes (currently blender-video; reverse-video is
// served by its dedicated /skills/reverse-video route to keep its client bundle lean).
export async function SkillsLanding({ skill }: { skill?: McpSkillCatalogCard }) {
  const skills = listPublishedMcpSkills();
  const active = skill ?? skills.find((item) => item.slug === 'reverse-video');
  if (!active || active.slug === 'reverse-video') {
    return <ReverseVideoLanding skill={skill} />;
  }
  const snapshot = await skillSnapshot();
  const examples = publishedExamples(active.slug, snapshot);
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
        faqs: skill.faqs,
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

  if (active.slug === 'blender-video') {
    return (
      <>
        <JsonLd data={data} />
        <BlenderVideoSkill skill={active} origin={origin} />
      </>
    );
  }
  const { SkillsPlayground } = await import('./skills-playground');
  return (
    <>
      <JsonLd data={data} />
      <SkillsPlayground
        mode={skill ? 'detail' : 'hub'}
        initialSkillSlug={skill?.slug}
        initialOrigin={origin}
        examples={examples}
      />
    </>
  );
}
